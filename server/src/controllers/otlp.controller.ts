import { NextFunction, Request, Response } from "express";
import { AppError, BadRequestError } from "../helpers/errors";
import { getRequestApp } from "../middlewares/auth.middleware";
import { OtlpFormatError, OtlpSpan, spansFromJson, spansFromProtobuf } from "../services/otlp/otlpDecoder";
import { recordSpans } from "../services/otlp/otlp.service";

// Where OpenTelemetry libraries send traces (OTEL_EXPORTER_OTLP_ENDPOINT=<address>/api/ingest/otlp). The answer follows the
// OTLP rules, not our own { success, message } form, because it is read by the library, not by a person.

const PROTOBUF = "application/x-protobuf";

function readSpans(req: Request): OtlpSpan[] {
  if (req.is(PROTOBUF)) return spansFromProtobuf(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
  if (req.is("application/json")) return spansFromJson(req.body);
  throw new AppError(415, `Send traces as ${PROTOBUF} or application/json.`);
}

export async function receiveTraces(req: Request, res: Response) {
  let spans: OtlpSpan[];
  try {
    spans = readSpans(req);
  } catch (err) {
    if (err instanceof OtlpFormatError) throw new BadRequestError(err.message);
    throw err;
  }
  const { rejected } = await recordSpans(getRequestApp(res), spans);

  if (req.is(PROTOBUF)) {
    // An empty protobuf message means "everything was accepted". Python's exporter only looks at the status.
    res.status(200).type(PROTOBUF).send(Buffer.alloc(0));
    return;
  }
  res.status(200).json(rejected > 0 ? { partialSuccess: { rejectedSpans: String(rejected), errorMessage: "Some spans could not be saved: a run can hold up to 1,000 steps." } } : { partialSuccess: {} });
}

// Only traces are kept. Metrics and logs, which the same library may send by default, get a short, clear answer.
export function rejectOtherSignals(_req: Request, _res: Response, next: NextFunction) {
  next(new AppError(404, "AgentReplay only records traces. Set OTEL_METRICS_EXPORTER=none and OTEL_LOGS_EXPORTER=none."));
}
