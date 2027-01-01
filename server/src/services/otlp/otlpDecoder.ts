// Turns an OTLP trace export into plain spans. OTLP is how every OpenTelemetry library sends its data. It comes in two
// forms: JSON, and protobuf (a compact binary format, the only one Python's exporter speaks). Both end up as OtlpSpan.
//
// The protobuf reader below knows only the few messages we need, from
// https://github.com/open-telemetry/opentelemetry-proto (trace.proto, common.proto, resource.proto). Field numbers never
// change in protobuf, and unknown fields are skipped, so newer exporters keep working.

export type AttributeValue = string | number | boolean | AttributeValue[] | { [key: string]: AttributeValue };
export type Attributes = Record<string, AttributeValue>;

export interface OtlpSpan {
  traceId: string; // 32 hex characters
  spanId: string; // 16 hex characters
  parentSpanId: string; // empty for the first span of a trace
  parentIsRemote: boolean; // the parent belongs to another service, so it may never be sent to us
  name: string;
  startMs: number;
  endMs: number;
  attributes: Attributes;
  events: { name: string; attributes: Attributes }[];
  failed: boolean;
  statusMessage: string;
  resource: Attributes;
}

export class OtlpFormatError extends Error {}

const STATUS_ERROR = 2;
// Two bits of `flags`: "we know where the parent is" and "it is in another process".
const PARENT_IS_REMOTE = 0x300;

const isTraceId = (id: string) => /^[0-9a-f]{32}$/.test(id) && !/^0+$/.test(id);

function finish(span: OtlpSpan, flags: number): OtlpSpan {
  return { ...span, parentIsRemote: (flags & PARENT_IS_REMOTE) === PARENT_IS_REMOTE, endMs: Math.max(span.endMs, span.startMs) };
}

// ---------- JSON ----------

type Json = Record<string, any>;
const arrayOf = (value: unknown): Json[] => (Array.isArray(value) ? value.filter((item) => item && typeof item === "object") : []);

function valueFromJson(value: Json | undefined, depth = 0): AttributeValue {
  if (!value || depth > 8) return "";
  if (value.stringValue !== undefined) return String(value.stringValue);
  if (value.intValue !== undefined) return Number(value.intValue); // whole numbers arrive as text
  if (value.doubleValue !== undefined) return Number(value.doubleValue);
  if (value.boolValue !== undefined) return Boolean(value.boolValue);
  if (value.arrayValue) return arrayOf(value.arrayValue.values).map((item) => valueFromJson(item, depth + 1));
  if (value.kvlistValue) return Object.fromEntries(arrayOf(value.kvlistValue.values).map((item) => [String(item.key), valueFromJson(item.value, depth + 1)]));
  return "";
}

const attributesFromJson = (list: unknown): Attributes => Object.fromEntries(arrayOf(list).map((item) => [String(item.key), valueFromJson(item.value)]));
const nanosToMs = (nanos: unknown) => Number(BigInt(/^\d{1,20}$/.test(String(nanos)) ? String(nanos) : "0") / 1000n) / 1000;

export function spansFromJson(body: unknown): OtlpSpan[] {
  if (!body || typeof body !== "object" || !Array.isArray((body as Json).resourceSpans)) throw new OtlpFormatError("This is not an OTLP trace export: resourceSpans is missing.");
  return arrayOf((body as Json).resourceSpans).flatMap((group) => {
    const resource = attributesFromJson(group.resource?.attributes);
    return arrayOf(group.scopeSpans).flatMap((scope) =>
      arrayOf(scope.spans).map((span) =>
        finish(
          {
            traceId: String(span.traceId ?? "").toLowerCase(),
            spanId: String(span.spanId ?? "").toLowerCase(),
            parentSpanId: String(span.parentSpanId ?? "").toLowerCase(),
            parentIsRemote: false,
            name: String(span.name ?? ""),
            startMs: nanosToMs(span.startTimeUnixNano),
            endMs: nanosToMs(span.endTimeUnixNano),
            attributes: attributesFromJson(span.attributes),
            events: arrayOf(span.events).map((event) => ({ name: String(event.name ?? ""), attributes: attributesFromJson(event.attributes) })),
            failed: span.status?.code === STATUS_ERROR || span.status?.code === "STATUS_CODE_ERROR",
            statusMessage: String(span.status?.message ?? ""),
            resource,
          },
          Number(span.flags) || 0
        )
      )
    );
  });
}

// ---------- protobuf ----------

interface Field {
  number: number;
  bytes: Buffer; // for text, bytes and nested messages
  value: bigint; // for whole numbers
  double: number; // for 8-byte numbers, read as a decimal
}

// A protobuf message is a list of (field number, wire type, value). Wire types: 0 = varint, 1 = 8 bytes, 2 = length + bytes, 5 = 4 bytes.
function readFields(message: Buffer): Field[] {
  const fields: Field[] = [];
  let at = 0;
  const need = (size: number) => {
    if (size < 0 || at + size > message.length) throw new OtlpFormatError("The protobuf data is cut off or damaged.");
  };
  const varint = () => {
    let result = 0n;
    for (let shift = 0n; shift < 70n; shift += 7n) {
      need(1);
      const byte = message[at++];
      result |= BigInt(byte & 0x7f) << shift;
      if (byte < 0x80) return BigInt.asUintN(64, result);
    }
    throw new OtlpFormatError("The protobuf data is damaged.");
  };
  const empty = Buffer.alloc(0);
  while (at < message.length) {
    const tag = Number(varint());
    const field: Field = { number: tag >>> 3, bytes: empty, value: 0n, double: 0 };
    switch (tag & 7) {
      case 0:
        field.value = varint();
        break;
      case 1:
        need(8);
        field.value = message.readBigUInt64LE(at);
        field.double = message.readDoubleLE(at);
        at += 8;
        break;
      case 2: {
        const size = Number(varint());
        need(size);
        field.bytes = message.subarray(at, at + size);
        at += size;
        break;
      }
      case 5:
        need(4);
        field.value = BigInt(message.readUInt32LE(at));
        at += 4;
        break;
      default:
        throw new OtlpFormatError("The protobuf data is damaged.");
    }
    fields.push(field);
  }
  return fields;
}

const nested = (fields: Field[], number: number) => fields.filter((field) => field.number === number).map((field) => readFields(field.bytes));
const last = (fields: Field[], number: number) => fields.filter((field) => field.number === number).pop();
const text = (fields: Field[], number: number) => last(fields, number)?.bytes.toString("utf8") ?? "";
const hex = (fields: Field[], number: number) => last(fields, number)?.bytes.toString("hex") ?? "";
const whole = (fields: Field[], number: number) => last(fields, number)?.value ?? 0n;

// AnyValue: 1 text, 2 true/false, 3 whole number, 4 decimal, 5 list, 6 named values, 7 bytes
function valueFromProto(fields: Field[], depth = 0): AttributeValue {
  const field = fields[fields.length - 1];
  if (!field || depth > 8) return "";
  if (field.number === 1) return field.bytes.toString("utf8");
  if (field.number === 2) return field.value !== 0n;
  if (field.number === 3) return Number(BigInt.asIntN(64, field.value));
  if (field.number === 4) return field.double;
  if (field.number === 5) return nested(readFields(field.bytes), 1).map((item) => valueFromProto(item, depth + 1));
  if (field.number === 6) return attributesFromProto(readFields(field.bytes), 1, depth + 1);
  return "";
}

function attributesFromProto(fields: Field[], number: number, depth = 0): Attributes {
  return Object.fromEntries(nested(fields, number).map((pair) => [text(pair, 1), valueFromProto(nested(pair, 2)[0] ?? [], depth)]));
}

export function spansFromProtobuf(body: Buffer): OtlpSpan[] {
  // ExportTraceServiceRequest: 1 = resource_spans. ResourceSpans: 1 = resource, 2 = scope_spans. ScopeSpans: 2 = spans.
  return nested(readFields(body), 1).flatMap((group) => {
    const resource = attributesFromProto(nested(group, 1)[0] ?? [], 1);
    return nested(group, 2).flatMap((scope) =>
      nested(scope, 2).map((span) => {
        const status = nested(span, 15)[0] ?? []; // 2 = message, 3 = code
        return finish(
          {
            traceId: hex(span, 1),
            spanId: hex(span, 2),
            parentSpanId: hex(span, 4),
            parentIsRemote: false,
            name: text(span, 5),
            startMs: nanosToMs(whole(span, 7)),
            endMs: nanosToMs(whole(span, 8)),
            attributes: attributesFromProto(span, 9),
            events: nested(span, 11).map((event) => ({ name: text(event, 2), attributes: attributesFromProto(event, 3) })),
            failed: Number(whole(status, 3)) === STATUS_ERROR,
            statusMessage: text(status, 2),
            resource,
          },
          Number(whole(span, 16))
        );
      })
    );
  });
}

export const isUsableSpan = (span: OtlpSpan) => isTraceId(span.traceId) && /^[0-9a-f]{16}$/.test(span.spanId) && span.startMs > 0;
