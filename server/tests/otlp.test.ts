import fs from "fs";
import path from "path";
import request from "supertest";
import zlib from "zlib";
import { createApp } from "../src/app";
import { Run } from "../src/models/run.model";
import { Step } from "../src/models/step.model";
import { spansFromJson, spansFromProtobuf } from "../src/services/otlp/otlpDecoder";
import { kindOf } from "../src/services/otlp/spanToStep";
import { startTestDb, stopTestDb } from "./helpers/testDb";

// Runs from apps that use OpenTelemetry instead of our SDK. The two files in fixtures/ are what the real libraries sent:
//   langgraph-trace.bin    LangGraph with OpenInference, through Python's exporter (protobuf)
//   vercel-ai-trace.json   the Vercel AI SDK, through the JavaScript exporter (JSON)

const app = createApp();
const fixture = (name: string) => fs.readFileSync(path.join(__dirname, "fixtures", name));
const PROTOBUF = "application/x-protobuf";
let apiKey: string;
let token: string;
let people = 0;

const post = (body: Buffer | object, type = "application/json", key = apiKey) => {
  const call = request(app).post("/api/ingest/otlp/v1/traces").set("x-api-key", key).set("content-type", type);
  return Buffer.isBuffer(body) ? call.serialize((value) => value as never).send(body) : call.send(body);
};
const stepsOf = async (externalId: string) => Step.find({ runId: (await Run.findOne({ externalId }))!._id }).sort({ index: 1 }).lean();

// A span as the JavaScript exporter writes it.
const TRACE = "0af7651916cd43dd8448eb211c80319c";
const attributes = (values: Record<string, string | number>) =>
  Object.entries(values).map(([key, value]) => ({ key, value: typeof value === "number" ? { intValue: String(value) } : { stringValue: value } }));
const span = (id: number, values: Record<string, string | number>, changes: object = {}) => ({
  traceId: TRACE,
  spanId: id.toString(16).padStart(16, "0"),
  parentSpanId: "00000000000000ff",
  name: `span ${id}`,
  startTimeUnixNano: String(1_790_000_000_000_000_000n + BigInt(id) * 1_000_000_000n),
  endTimeUnixNano: String(1_790_000_000_000_000_000n + BigInt(id) * 1_000_000_000n + 250_000_000n),
  attributes: attributes(values),
  ...changes,
});
const batch = (...spans: object[]) => ({ resourceSpans: [{ resource: { attributes: attributes({ "service.name": "refund-agent" }) }, scopeSpans: [{ spans }] }] });
const chat = { "gen_ai.operation.name": "chat", "gen_ai.request.model": "gpt-4o-mini", "gen_ai.usage.input_tokens": 20, "gen_ai.usage.output_tokens": 5 };
const wholeRun = (changes: object = {}) => span(0, { "gen_ai.operation.name": "invoke_agent", "gen_ai.agent.name": "Refund agent" }, { spanId: "00000000000000ff", parentSpanId: "", endTimeUnixNano: "1790000009000000000", ...changes });

beforeAll(startTestDb);
afterAll(stopTestDb);
beforeEach(async () => {
  await Promise.all([Run.deleteMany({}), Step.deleteMany({})]); // the tests share one trace id
  const signup = await request(app).post("/api/auth/signup").send({ workspaceName: "Otel team", name: "Asha", email: `otel${++people}@example.com`, password: "Password@123" });
  token = signup.body.data.token;
  apiKey = (await request(app).post("/api/apps").set("authorization", `Bearer ${token}`).send({ name: "Refunds" })).body.data.apiKey;
});

describe("what the real libraries send", () => {
  it("records a LangGraph run sent by Python (protobuf), and finds the mistake in it", async () => {
    const body = fixture("langgraph-trace.bin");
    const res = await post(body, PROTOBUF);
    expect([res.status, res.headers["content-type"]]).toEqual([200, PROTOBUF]);
    const traceId = spansFromProtobuf(body)[0].traceId;
    expect(await Run.findOne({ externalId: traceId }).lean()).toMatchObject({ name: "LangGraph", status: "ok", tags: ["refund-agent"], stepCount: 2, totalTokens: 52, problemCount: 1 });

    const [lookup, answer] = await stepsOf(traceId);
    expect(lookup).toMatchObject({ type: "tool", name: "find_order", input: "1042", output: expect.stringContaining('"1041"') });
    expect(answer).toMatchObject({ type: "llm", output: "Your refund for order 1041 is ₹1,800." });
    // The same form as our own SDK, so the prompt can be changed and run again.
    expect(JSON.parse(answer.input)).toMatchObject({ system: "You are a polite support agent.", messages: [{ role: "user", content: expect.stringContaining("Refund for order 1042") }] });
  });

  it("records a Vercel AI SDK run sent by JavaScript (JSON), and the prompt can be changed in a fork", async () => {
    const body = JSON.parse(fixture("vercel-ai-trace.json").toString());
    expect((await post(body)).body).toEqual({ partialSuccess: {} });
    const traceId = spansFromJson(body)[0].traceId;
    const run = (await Run.findOne({ externalId: traceId }).lean())!;
    expect(run).toMatchObject({ name: "order-helper", status: "ok", userRef: "u1", model: "demo-model", stepCount: 3 });
    expect((await stepsOf(traceId)).map((step) => [step.type, step.name])).toEqual([["llm", "ask_ai"], ["tool", "find_order"], ["llm", "ask_ai"]]);

    const fork = await request(app).post(`/api/runs/${run._id}/fork`).set("authorization", `Bearer ${token}`).send({ fromStepIndex: 2, edits: { 2: { prompt: "How much is order 1050?" } } });
    expect(fork.status).toBe(201);
  });

  it("also takes compressed data", async () => {
    const res = await request(app).post("/api/ingest/otlp/v1/traces").set({ "x-api-key": apiKey, "content-type": PROTOBUF, "content-encoding": "gzip" }).serialize((value) => value as never).send(zlib.gzipSync(fixture("langgraph-trace.bin")));
    expect(res.status).toBe(200);
  });
});

describe("a run that arrives in pieces", () => {
  it("numbers the steps in order, waits for the last piece, and saves a repeated piece once", async () => {
    const first = batch(span(2, { "gen_ai.operation.name": "execute_tool", "gen_ai.tool.name": "find_order" }), span(1, chat));
    await post(first);
    expect(await Run.findOne({ externalId: TRACE }).lean()).toMatchObject({ status: "running", stepCount: 2 });
    await post(first); // the exporter did not hear our answer and tries again
    await post(batch(span(3, chat), wholeRun()));
    const steps = await stepsOf(TRACE);
    expect(steps.map((step) => [step.index, step.type])).toEqual([[0, "llm"], [1, "tool"], [2, "llm"]]);
    expect(await Run.findOne({ externalId: TRACE }).lean()).toMatchObject({ name: "Refund agent", status: "ok", stepCount: 3, durationMs: 9000, totalTokens: 50, problemCount: 0 });
  });

  it("loses nothing when pieces arrive at the same moment", async () => {
    await Promise.all([1, 11, 21, 31].map((from) => post(batch(...Array.from({ length: 10 }, (_, index) => span(from + index, chat))))));
    const steps = await stepsOf(TRACE);
    expect(steps).toHaveLength(40);
    expect(new Set(steps.map((step) => step.index)).size).toBe(40);
  });

  it("says how many did not fit in one run", async () => {
    const many = (from: number) => batch(...Array.from({ length: 600 }, (_, index) => span(from + index, chat)));
    await post(many(1000));
    expect((await post(many(2000))).body.partialSuccess).toMatchObject({ rejectedSpans: "200" });
    expect((await stepsOf(TRACE)).length).toBe(1000);
  });
});

describe("reading spans", () => {
  const nameOnly = (values: Record<string, string>, name = "x") => kindOf({ name, attributes: values });

  it("keeps AI calls, tools and lookups, and leaves everything else out", () => {
    expect(nameOnly({ "gen_ai.operation.name": "chat" })).toBe("llm");
    expect(nameOnly({ "gen_ai.operation.name": "execute_tool" })).toBe("tool");
    expect(nameOnly({ "gen_ai.operation.name": "embeddings" })).toBeNull();
    expect(nameOnly({ "openinference.span.kind": "RETRIEVER" })).toBe("retrieval");
    expect(nameOnly({ "openinference.span.kind": "CHAIN" })).toBe("agent");
    expect(nameOnly({}, "ai.generateText.doGenerate")).toBe("llm");
    expect(nameOnly({ "gen_ai.request.model": "m" }, "ai.generateText")).toBe("agent"); // the outer span would count twice
    expect(nameOnly({ "http.request.method": "GET" }, "GET /orders")).toBeNull();
  });

  it("does not make a run from ordinary web requests", async () => {
    await post(batch(span(1, { "http.request.method": "GET" }), span(0, {}, { spanId: "00000000000000ff", parentSpanId: "", name: "GET /orders" })));
    expect(await Run.countDocuments({ externalId: TRACE })).toBe(0);
  });

  it("understands the newest and the older names, errors, and a parent in another service", async () => {
    const parts = (role: string, content: string) => JSON.stringify([{ role, parts: [{ type: "text", content }] }]);
    await post(
      batch(
        span(1, { ...chat, "gen_ai.system_instructions": '[{"type":"text","content":"Be kind."}]', "gen_ai.input.messages": parts("user", "Hi"), "gen_ai.output.messages": parts("assistant", "Hello!") }),
        span(2, { ...chat, "gen_ai.prompt.0.role": "system", "gen_ai.prompt.0.content": "Be kind.", "gen_ai.prompt.1.role": "user", "gen_ai.prompt.1.content": "Hi", "gen_ai.completion.0.content": "Hello!" }),
        span(3, { "gen_ai.operation.name": "execute_tool", "gen_ai.tool.name": "pay" }, { status: { code: 2 }, events: [{ name: "exception", attributes: attributes({ "exception.message": "Card declined" }) }] }),
        // Started by another service that sends its own traces somewhere else: this is still the whole run for us.
        span(0, { "gen_ai.operation.name": "invoke_agent" }, { spanId: "00000000000000ff", parentSpanId: "00000000000000aa", flags: 0x301, status: { code: 2 } })
      )
    );
    const [newest, older, tool] = await stepsOf(TRACE);
    for (const step of [newest, older]) {
      expect(JSON.parse(step.input)).toEqual({ model: "gpt-4o-mini", system: "Be kind.", messages: [{ role: "user", content: "Hi" }] });
      expect(step.output).toBe("Hello!");
    }
    expect(tool.error).toBe("Card declined");
    expect((await Run.findOne({ externalId: TRACE }).lean())!.status).toBe("failed");
  });

  it("hides secrets like the SDK's door does", async () => {
    await post(batch(span(1, { ...chat, "gen_ai.prompt": "My email is ravi@example.com and my key is sk-abcdefghijklmnopqrstuvwx" }), wholeRun()));
    const [step] = await stepsOf(TRACE);
    expect(step.input).toContain("[email hidden]");
    expect(step.input).toContain("[secret hidden]");
  });
});

describe("who and what is accepted", () => {
  it("needs a key, takes only traces, and refuses damaged data without breaking", async () => {
    expect((await post(batch(span(1, chat)), "application/json", "ar_wrong")).status).toBe(401);
    expect((await post({ hello: "world" })).status).toBe(400);
    expect((await post(Buffer.from("text"), "text/plain")).status).toBe(415);
    const metrics = await request(app).post("/api/ingest/otlp/v1/metrics").set("x-api-key", apiKey).send({});
    expect([metrics.status, metrics.body.message]).toEqual([404, expect.stringContaining("only records traces")]);

    const good = fixture("langgraph-trace.bin");
    for (const size of [1, 7, 100, 1500, good.length - 3]) expect((await post(good.subarray(0, size), PROTOBUF)).status).toBe(400);
    expect((await post(Buffer.alloc(200, 0xff), PROTOBUF)).status).toBe(400);
  });

  it("keeps two apps apart even when they send the same trace id", async () => {
    await post(batch(span(1, chat), wholeRun()));
    const other = (await request(app).post("/api/apps").set("authorization", `Bearer ${token}`).send({ name: "Other" })).body.data.apiKey;
    await post(batch(span(1, chat), wholeRun()), "application/json", other);
    expect(await Run.countDocuments({ externalId: TRACE })).toBe(2);
  });
});
