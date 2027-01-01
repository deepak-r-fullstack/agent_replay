import { IngestStep } from "../ingest/ingestSchemas";
import { AttributeValue, Attributes, OtlpSpan } from "./otlpDecoder";

// Reads one OpenTelemetry span as a step a person can replay: an AI call, a tool or a lookup. Libraries do not agree on the
// names yet, so the main ones are understood:
//   - OpenTelemetry's own GenAI names (gen_ai.operation.name, gen_ai.input.messages, gen_ai.tool.name ...)
//   - the older form many libraries still send (gen_ai.prompt.0.content, gen_ai.completion.0.content)
//   - OpenInference (openinference.span.kind, input.value, output.value), used for LangChain, LangGraph and LlamaIndex
//   - the Vercel AI SDK (ai.prompt.messages, ai.response.text, ai.toolCall.name)
// Anything else (a web request, a database call, the span around the whole agent) is not a step, and is left out.

type Kind = "llm" | "tool" | "retrieval" | "agent";

const first = (attributes: Attributes, ...keys: string[]) => {
  for (const key of keys) {
    const value = attributes[key];
    if (value !== undefined && value !== "") return value;
  }
  return undefined;
};
const asText = (value: AttributeValue | undefined) => (value === undefined ? "" : typeof value === "string" ? value : JSON.stringify(value));
const asNumber = (value: AttributeValue | undefined) => (Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0);

const BY_OPERATION: Record<string, Kind> = {
  chat: "llm",
  text_completion: "llm",
  generate_content: "llm",
  execute_tool: "tool",
  retrieval: "retrieval",
  invoke_agent: "agent",
  invoke_workflow: "agent",
  create_agent: "agent",
};
const BY_OPENINFERENCE: Record<string, Kind> = { LLM: "llm", TOOL: "tool", RETRIEVER: "retrieval", AGENT: "agent", CHAIN: "agent" };

export function kindOf({ name, attributes }: Pick<OtlpSpan, "name" | "attributes">): Kind | null {
  const openInference = BY_OPENINFERENCE[asText(attributes["openinference.span.kind"]).toUpperCase()];
  if (openInference) return openInference;
  // The AI SDK wraps each real model call ("….doGenerate") in an outer span with the same details. Only the inner one counts.
  const aiSdk = asText(first(attributes, "ai.operationId")) || (name.startsWith("ai.") ? name.split(" ")[0] : "");
  if (aiSdk) return aiSdk === "ai.toolCall" ? "tool" : /\.do(Generate|Stream)$/.test(aiSdk) ? "llm" : /^ai\.(generate|stream)/.test(aiSdk) ? "agent" : null;
  const operation = asText(attributes["gen_ai.operation.name"]);
  if (operation) return BY_OPERATION[operation] ?? null;
  if (attributes["gen_ai.tool.name"] !== undefined) return "tool";
  return first(attributes, "gen_ai.request.model", "gen_ai.response.model") !== undefined ? "llm" : null;
}

// ---------- what the AI was asked and what it said ----------

interface Message {
  role: string;
  content: string;
}

function parsed(value: AttributeValue | undefined): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

// A message's content is plain text, or a list of parts: {"type":"text","content":"..."}, a tool call, a tool's answer.
function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return content === undefined || content === null ? "" : JSON.stringify(content);
  return content
    .map((part) => {
      if (typeof part === "string") return part;
      if (!part || typeof part !== "object") return "";
      const { type, text, content: inner } = part as Record<string, unknown>;
      return (type === "text" || type === undefined) && typeof (text ?? inner) === "string" ? String(text ?? inner) : JSON.stringify(part);
    })
    .filter(Boolean)
    .join("\n");
}

function toMessages(value: unknown, role: string): Message[] {
  if (value === undefined || value === "") return [];
  if (!Array.isArray(value)) {
    const single = value as Record<string, unknown>;
    if (typeof value === "object" && value && Array.isArray(single.messages)) return toMessages(single.messages, role);
    return [{ role, content: contentText(value) }];
  }
  return value.map((item) => {
    if (!item || typeof item !== "object") return { role, content: String(item) };
    const message = (item as Record<string, any>).message ?? item; // OpenInference wraps each one
    const parts = message.parts ?? message.content;
    const calls = message.tool_calls ?? message.toolCalls;
    return { role: String(message.role ?? role), content: [contentText(parts), calls ? JSON.stringify(calls) : ""].filter(Boolean).join("\n") };
  });
}

// gen_ai.prompt.0.role, gen_ai.prompt.0.content, gen_ai.prompt.1.role ... and llm.input_messages.0.message.role ...
function numberedMessages(attributes: Attributes, prefix: string, role: string): Message[] {
  const messages: Record<number, Message> = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (!key.startsWith(`${prefix}.`)) continue;
    const [, index, field] = /^(\d+)\.(.+)$/.exec(key.slice(prefix.length + 1)) ?? [];
    if (!index) continue;
    const message = (messages[Number(index)] ??= { role, content: "" });
    const name = field.replace(/^message\./, "");
    if (name === "role") message.role = asText(value);
    else if (name === "content") message.content = contentText(parsed(value)) + message.content;
    else if (/^(tool_calls|contents)\b/.test(name) && /(name|arguments|text)$/.test(name)) message.content += `${message.content ? " " : ""}${asText(value)}`;
  }
  return Object.keys(messages).sort((a, b) => Number(a) - Number(b)).map((index) => messages[Number(index)]);
}

const eventMessages = (span: OtlpSpan, event: string, attribute: string, role: string) =>
  span.events.filter((item) => item.name === event).flatMap((item) => toMessages(parsed(item.attributes[attribute]), role));

const firstNonEmpty = (...options: (() => Message[])[]) => {
  for (const option of options) {
    const messages = option();
    if (messages.length > 0) return messages;
  }
  return [];
};

function aiCallText(span: OtlpSpan, model: string) {
  const { attributes } = span;
  const messages = firstNonEmpty(
    () => toMessages(parsed(first(attributes, "gen_ai.input.messages", "ai.prompt.messages")), "user"),
    () => eventMessages(span, "gen_ai.client.inference.operation.details", "gen_ai.input.messages", "user"),
    () => numberedMessages(attributes, "gen_ai.prompt", "user"),
    () => numberedMessages(attributes, "llm.input_messages", "user"),
    () => toMessages(parsed(first(attributes, "gen_ai.prompt", "ai.prompt", "input.value")), "user"),
    () => eventMessages(span, "gen_ai.content.prompt", "gen_ai.prompt", "user")
  );
  const answers = firstNonEmpty(
    () => toMessages(parsed(attributes["gen_ai.output.messages"]), "assistant"),
    () => eventMessages(span, "gen_ai.client.inference.operation.details", "gen_ai.output.messages", "assistant"),
    () => toMessages(first(attributes, "ai.response.text", "ai.response.object", "ai.response.toolCalls"), "assistant"),
    () => numberedMessages(attributes, "gen_ai.completion", "assistant"),
    () => numberedMessages(attributes, "llm.output_messages", "assistant"),
    () => toMessages(parsed(first(attributes, "gen_ai.completion", "output.value")), "assistant"),
    () => eventMessages(span, "gen_ai.content.completion", "gen_ai.completion", "assistant")
  );
  const system = [contentText(parsed(attributes["gen_ai.system_instructions"])), ...messages.filter((message) => message.role === "system").map((message) => message.content)].filter(Boolean).join("\n\n");
  const rest = messages.filter((message) => message.role !== "system");
  return {
    // The same form our own SDK records, so the prompt can be read, changed and run again.
    input: messages.length > 0 || system ? JSON.stringify({ model, ...(system ? { system } : {}), messages: rest }) : "",
    output: answers.map((answer) => answer.content).join("\n"),
  };
}

// ---------- the step ----------

function errorOf(span: OtlpSpan) {
  if (!span.failed) return "";
  const exception = span.events.find((event) => event.name === "exception")?.attributes ?? {};
  return span.statusMessage || asText(first(exception, "exception.message", "exception.type")) || asText(span.attributes["error.type"]) || "This step failed.";
}

export type StepFromSpan = Omit<IngestStep, "runId" | "index">;

/** Null when the span is not a step. */
export function spanToStep(span: OtlpSpan): StepFromSpan | null {
  const kind = kindOf(span);
  if (!kind || kind === "agent") return null;
  const { attributes } = span;
  const shared = { durationMs: Math.round(span.endMs - span.startMs), startedAt: new Date(span.startMs), error: errorOf(span) };

  if (kind === "llm") {
    const model = asText(first(attributes, "gen_ai.response.model", "gen_ai.request.model", "llm.model_name", "ai.model.id"));
    const tokens = first(attributes, "llm.token_count.total", "gen_ai.usage.total_tokens", "llm.usage.total_tokens");
    const inAndOut =
      asNumber(first(attributes, "gen_ai.usage.input_tokens", "gen_ai.usage.prompt_tokens", "llm.token_count.prompt")) +
      asNumber(first(attributes, "gen_ai.usage.output_tokens", "gen_ai.usage.completion_tokens", "llm.token_count.completion"));
    // The AI SDK calls every one of these "ai.generateText.doGenerate", which tells a person nothing.
    const name = span.name.startsWith("ai.") ? "ask_ai" : span.name;
    return { type: "llm", name, model, ...aiCallText(span, model), tokens: inAndOut || asNumber(tokens), costUsd: asNumber(first(attributes, "llm.cost.total", "gen_ai.usage.cost")), ...shared };
  }

  const lookedUp = asText(first(attributes, "output.value", "gen_ai.retrieval.documents", "gen_ai.tool.call.result", "ai.toolCall.result"));
  return {
    type: kind,
    name: asText(first(attributes, "gen_ai.tool.name", "tool.name", "ai.toolCall.name", "gen_ai.data_source.id")) || span.name,
    model: "",
    input: asText(first(attributes, "gen_ai.tool.call.arguments", "ai.toolCall.args", "gen_ai.retrieval.query.text", "input.value")),
    output: lookedUp,
    tokens: 0,
    costUsd: 0,
    ...shared,
  };
}

/** The name people see for the whole run, from the span around the agent. */
export function agentNameOf(span: OtlpSpan) {
  return kindOf(span) === "agent" ? asText(first(span.attributes, "gen_ai.agent.name", "gen_ai.workflow.name", "agent.name", "ai.telemetry.functionId")) : "";
}

export function userOf(span: OtlpSpan) {
  return asText(first(span.attributes, "user.id", "enduser.id", "ai.telemetry.metadata.userId", "gen_ai.conversation.id", "session.id"));
}
