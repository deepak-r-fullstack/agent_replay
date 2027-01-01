// Finds record numbers in text or JSON, together with what kind of record they are: "order 1042", {"orderId":"1042"}
// and "booking BK-5521" all become order → 1042, booking → BK-5521. Plain reading, no AI, and careful on purpose:
// a number with no record word next to it (an amount, a date) is never taken for a record number.

const RECORD_WORDS =
  "order|booking|reservation|invoice|ticket|customer|client|patient|user|account|case|claim|visit|payment|shipment|product|employee|caregiver|appointment|contract|subscription|policy|flight|issue";

// "order 1042", "order #1042", "order number 1042", "order: BK-1042", "orders 1042"
const IN_TEXT = new RegExp(`\\b(${RECORD_WORDS})s?\\s*(?:number|no\\.?|id|code|ref)?\\s*[:#]?\\s*#?((?:[A-Za-z]{1,8}-)?\\d{3,12})\\b(?![.,]\\d)`, "gi");

const ID_KEY = /^(.+?)_?(?:id|code|number|no|ref)s?$/i;
const LOOKS_LIKE_ID = /^#?(?:[A-Za-z]{1,10}[-_])?\d{3,12}$/;
const isRecordWord = new RegExp(`^(?:${RECORD_WORDS})$`, "i");

export type RecordIds = Map<string, Set<string>>;

function add(ids: RecordIds, kind: string, value: string) {
  const key = kind.toLowerCase();
  ids.set(key, (ids.get(key) ?? new Set()).add(value.replace(/^#/, "").toUpperCase()));
}

export function parseJson(text: string): unknown {
  const trimmed = text.trim();
  if (!/^[[{]/.test(trimmed)) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

// Python prints its data with single quotes: {'orderId': '1042', 'paid': True}. LangChain tools often record that form.
function parsePythonData(text: string): unknown {
  const trimmed = text.trim();
  if (!/^(\{'|\[\{'|\[')/.test(trimmed) || trimmed.includes('"')) return undefined;
  return parseJson(trimmed.replace(/'/g, '"').replace(/\bTrue\b/g, "true").replace(/\bFalse\b/g, "false").replace(/\bNone\b/g, "null"));
}

// "orderId" -> "order", "booking_code" -> "booking", "order" -> "order"; anything else is not a record.
function recordWordOf(key: string) {
  const name = ID_KEY.exec(key)?.[1] ?? key;
  const lastWord = name.split(/[_\s-]|(?=[A-Z])/).filter(Boolean).pop() ?? "";
  return isRecordWord.test(lastWord) ? lastWord.toLowerCase() : null;
}

function collect(value: unknown, ids: RecordIds, key = "", depth = 0) {
  if (depth > 6 || value === null || value === undefined) return;
  if (Array.isArray(value)) return value.slice(0, 50).forEach((item) => collect(item, ids, key, depth + 1));
  if (typeof value === "object") return Object.entries(value).forEach(([name, item]) => collect(item, ids, name, depth + 1));
  const text = String(value);
  const word = key ? recordWordOf(key) : null;
  if (word && LOOKS_LIKE_ID.test(text)) return add(ids, word, text);
  if (typeof value === "string") for (const [, kind, id] of text.matchAll(IN_TEXT)) add(ids, kind, id);
}

/** `stepName` helps with a bare number: "1042" sent to a tool named find_order is an order. */
export function recordIdsIn(text: string, stepName = ""): RecordIds {
  const ids: RecordIds = new Map();
  if (stepName && LOOKS_LIKE_ID.test(text.trim())) {
    const word = stepName.split(/[_\s.-]|(?=[A-Z])/).map(recordWordOf).find(Boolean);
    if (word) add(ids, word, text.trim());
    return ids;
  }
  const parsed = parseJson(text) ?? parsePythonData(text);
  collect(parsed === undefined ? text : parsed, ids);
  return ids;
}

// "1042" and "ORD-1042" are the same record; "BK-1042" and "CU-1042" are not.
export function sameRecord(a: string, b: string) {
  if (a === b) return true;
  const [lettersA, lettersB] = [a, b].map((id) => id.replace(/[-_]?\d+$/, ""));
  return (!lettersA || !lettersB) && a.replace(/\D/g, "") === b.replace(/\D/g, "");
}

export const hasSameRecord = (ids: Iterable<string>, wanted: Iterable<string>) => [...ids].some((id) => [...wanted].some((other) => sameRecord(id, other)));
