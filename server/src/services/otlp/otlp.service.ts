import { MAX_STEPS_PER_BATCH, MAX_STEPS_PER_RUN, UNTITLED_RUN_NAME } from "../../constants";
import { AppDoc } from "../../models/app.model";
import { Run } from "../../models/run.model";
import { Step } from "../../models/step.model";
import { ingestBatch } from "../ingest/ingest.service";
import { IngestRun, IngestStep } from "../ingest/ingestSchemas";
import { isUsableSpan, OtlpSpan } from "./otlpDecoder";
import { agentNameOf, spanToStep, userOf } from "./spanToStep";

// Records runs sent by any OpenTelemetry library, so an app does not need our SDK. One trace is one run. Everything is saved
// through the same ingestBatch as the SDK, so the same secrets are hidden and the same limits count.
//
// OpenTelemetry sends a span when it ENDS, in groups, so a long run arrives in pieces and its first span arrives last:
//   - each new step takes the next free number in its run, in the order the steps started within that piece
//   - a span that is sent again (a retry) is recognised by its span id and skipped
//   - the run shows as running until the span around the whole run arrives with its name, time and result

export interface OtlpResult {
  runs: number;
  steps: number;
  rejected: number; // steps that did not fit in a run, or spans we could not read
}

const isWholeRun = (span: OtlpSpan) => span.parentSpanId === "" || span.parentIsRemote;

function runUpdateFrom(traceId: string, spans: OtlpSpan[], alreadyNamed: boolean): IngestRun {
  const root = spans.find(isWholeRun);
  const agentName = spans.map(agentNameOf).find(Boolean);
  const user = spans.map(userOf).find(Boolean);
  const service = String(spans[0].resource["service.name"] ?? "");
  // The agent's own name is the best one. It may have arrived earlier than the span around everything ("POST /chat").
  const name = agentName || (alreadyNamed ? undefined : root?.name);
  return {
    id: traceId,
    startedAt: new Date(Math.min(...spans.map((span) => span.startMs))),
    ...(name ? { name } : {}),
    ...(user ? { userRef: user } : {}),
    ...(service && !service.startsWith("unknown_service") ? { tags: [service] } : {}),
    ...(root ? { status: root.failed ? ("failed" as const) : ("ok" as const), durationMs: Math.round(root.endMs - root.startMs) } : {}),
  };
}

// Takes `count` step numbers in one atomic update, so two pieces arriving together never use the same number.
async function takeStepNumbers(app: AppDoc, traceId: string, count: number) {
  const before = await Run.findOneAndUpdate({ appId: app._id, externalId: traceId }, { $inc: { spanStepsTaken: count } }, { new: false }).select("spanStepsTaken").lean();
  return before?.spanStepsTaken ?? 0;
}

async function recordTrace(app: AppDoc, traceId: string, spans: OtlpSpan[]) {
  const steps = spans
    .map((span) => ({ span, step: spanToStep(span) }))
    .filter((item): item is { span: OtlpSpan; step: NonNullable<typeof item.step> } => item.step !== null)
    .sort((a, b) => a.span.startMs - b.span.startMs || a.span.endMs - b.span.endMs);

  const known = await Run.findOne({ appId: app._id, externalId: traceId }).select("_id name").lean();
  const update = runUpdateFrom(traceId, spans, Boolean(known && known.name !== UNTITLED_RUN_NAME));
  // A trace with no AI in it (an ordinary web request in the same app) is not worth a run.
  if (steps.length === 0 && !known && !spans.some(agentNameOf)) return { runs: 0, steps: 0, rejected: 0 };

  const sentBefore = new Set(known ? (await Step.find({ runId: known._id, spanId: { $in: steps.map(({ span }) => span.spanId) } }).select("spanId").lean()).map((step) => step.spanId) : []);
  const fresh = steps.filter(({ span }, position) => !sentBefore.has(span.spanId) && steps.findIndex((other) => other.span.spanId === span.spanId) === position);

  // The run first (its numbers are kept on it), but its result last: the checks for hidden mistakes need all the steps.
  await ingestBatch(app, { runs: [{ id: traceId, startedAt: update.startedAt }], steps: [] });
  const from = fresh.length > 0 ? await takeStepNumbers(app, traceId, fresh.length) : 0;
  const numbered: IngestStep[] = fresh.map(({ span, step }, position) => ({ ...step, runId: traceId, index: from + position, spanId: span.spanId }));
  const fitting = numbered.filter((step) => step.index < MAX_STEPS_PER_RUN);

  for (let start = 0; start < fitting.length; start += MAX_STEPS_PER_BATCH) {
    await ingestBatch(app, { runs: [], steps: fitting.slice(start, start + MAX_STEPS_PER_BATCH) });
  }
  await ingestBatch(app, { runs: [update], steps: [] });
  return { runs: 1, steps: fitting.length, rejected: numbered.length - fitting.length };
}

export async function recordSpans(app: AppDoc, spans: OtlpSpan[]): Promise<OtlpResult> {
  const byTrace = new Map<string, OtlpSpan[]>();
  const usable = spans.filter(isUsableSpan);
  for (const span of usable) byTrace.set(span.traceId, [...(byTrace.get(span.traceId) ?? []), span]);

  const total: OtlpResult = { runs: 0, steps: 0, rejected: spans.length - usable.length };
  for (const [traceId, group] of byTrace) {
    const result = await recordTrace(app, traceId, group);
    total.runs += result.runs;
    total.steps += result.steps;
    total.rejected += result.rejected;
  }
  return total;
}
