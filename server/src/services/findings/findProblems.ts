import { editablePromptOf } from "../forks/forkText";
import { hasSameRecord, parseJson, recordIdsIn } from "./recordIds";

// ---------------------------------------------------------------------------
// Looks for mistakes that raised no error. An AI run can end as "Done" and still be wrong: the lookup returned another
// order, a tool answered "failed" and nobody read it, or the AI gave an amount that is nowhere in the data.
//
// These are plain rules over the recorded text. No AI is asked, so the check is free, gives the same answer every time,
// and each finding says exactly what it saw. They can miss a mistake and they can be wrong, so the words say
// "worth checking", and nothing is ever changed or stopped because of a finding.
// ---------------------------------------------------------------------------

export interface CheckedStep {
  index: number;
  type: string;
  name: string;
  input: string;
  output: string;
  error: string;
  durationMs: number;
  origin?: string | null;
}

export interface CheckedRun {
  name: string;
  status: string;
  durationMs: number;
  parentRunId?: unknown;
}

export const FINDING_KINDS = ["wrong_record", "hidden_error", "ignored_failure", "broken_answer", "unsupported_number", "empty_result", "repeated_call", "slow_step"] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

export interface Finding {
  kind: FindingKind;
  // problem: very likely a mistake. check: worth a look. note: good to know, never counted as a problem.
  level: "problem" | "check" | "note";
  stepIndex: number;
  title: string;
  detail: string;
  laterSteps: number[]; // steps after it that carried the same mistake on
}

const MAX_FINDINGS = 20;
const quoted = (step: CheckedStep) => `"${step.name || "untitled"}"`;
const listOf = (ids: Iterable<string>) => [...ids].slice(0, 3).join(", ");

// ---------- 1. the wrong record ----------

// Steps that are meant to return other records than the one they were given.
const RETURNS_OTHERS = /related|similar|search|history|recent|recommend|suggest|available|candidate|free|list/i;

// What a step is about: the details a tool got, or what the AI said.
const subjectOf = (step: CheckedStep) => (step.type === "llm" ? recordIdsIn(step.output) : recordIdsIn(step.input, step.name));

function findWrongRecord(run: CheckedRun, steps: CheckedStep[]): Finding[] {
  const findings: Finding[] = [];

  // A lookup that was asked about one record and returned another one.
  for (const step of steps) {
    if (step.type === "llm" || step.error || RETURNS_OTHERS.test(step.name)) continue;
    const asked = recordIdsIn(step.input, step.name);
    for (const [kind, found] of recordIdsIn(step.output)) {
      const wanted = asked.get(kind);
      if (!wanted || hasSameRecord(found, wanted)) continue;
      findings.push({
        kind: "wrong_record",
        level: "problem",
        stepIndex: step.index,
        title: `It asked about ${kind} ${listOf(wanted)}, but got ${kind} ${listOf(found)}`,
        detail: `The step ${quoted(step)} did not fail, so the run carried on with the wrong ${kind}.`,
        laterSteps: steps.filter((later) => later.index > step.index && onlyAbout(later, kind, found, wanted)).map((later) => later.index),
      });
    }
  }
  if (findings.length > 0) return findings;

  // No lookup went wrong, but a later step works on another record than the request was about.
  const first = steps[0];
  if (!first) return findings;
  const request = recordIdsIn(`${run.name}\n${first.type === "llm" ? editablePromptOf(first.input) : ""}`);
  if (first.type !== "llm") for (const [kind, ids] of recordIdsIn(first.input, first.name)) ids.forEach((id) => request.set(kind, (request.get(kind) ?? new Set()).add(id)));
  for (const [kind, wanted] of request) {
    if (wanted.size !== 1) continue; // a request about several records proves nothing
    const wrong = steps.filter((step) => {
      if (RETURNS_OTHERS.test(step.name)) return false;
      const ids = subjectOf(step).get(kind);
      return Boolean(ids) && !hasSameRecord(ids!, wanted);
    });
    if (wrong.length === 0) continue;
    const used = subjectOf(wrong[0]).get(kind)!;
    findings.push({
      kind: "wrong_record",
      level: "problem",
      stepIndex: wrong[0].index,
      title: `The request was about ${kind} ${listOf(wanted)}, but this step used ${kind} ${listOf(used)}`,
      detail: `No step before ${quoted(wrong[0])} explains the change.`,
      laterSteps: wrong.slice(1).map((step) => step.index),
    });
  }
  return findings;
}

function onlyAbout(step: CheckedStep, kind: string, found: Set<string>, wanted: Set<string>) {
  const ids = subjectOf(step).get(kind);
  return Boolean(ids) && hasSameRecord(ids!, found) && !hasSameRecord(ids!, wanted);
}

// ---------- 2. errors nobody noticed ----------

// An answer that says it failed, from a step that was recorded as fine.
function errorInside(output: string): string | null {
  const parsed = parseJson(output);
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const answer = parsed as Record<string, unknown>;
    const said = [answer.error, answer.errorMessage, answer.message].find((value) => typeof value === "string" && value) as string | undefined;
    const code = Number(answer.statusCode ?? answer.status_code);
    const failed =
      answer.success === false || answer.ok === false || answer.isError === true || (typeof answer.error === "string" && answer.error !== "") || (answer.error !== null && typeof answer.error === "object") ||
      (typeof answer.status === "string" && /^(error|failed|failure)$/i.test(answer.status)) || (code >= 400 && code <= 599);
    return failed ? said || "the answer says it failed" : null;
  }
  const line = output.trim().split("\n")[0];
  return /^(error|exception|traceback|fatal|unhandled)\b[:\s(]/i.test(line) ? line : null;
}

const shorten = (text: string, length = 140) => (text.length > length ? `${text.slice(0, length)}…` : text);

function findErrors(run: CheckedRun, steps: CheckedStep[]): Finding[] {
  const findings: Finding[] = [];
  steps.forEach((step, position) => {
    const later = steps.slice(position + 1);
    const workedLater = later.some((other) => other.name === step.name && !other.error && !errorInside(other.output));
    if (workedLater) return; // it was tried again and worked
    const hidden = step.type !== "llm" && !step.error ? errorInside(step.output) : null;
    if (hidden) {
      findings.push({
        kind: "hidden_error",
        level: "problem",
        stepIndex: step.index,
        title: `${quoted(step)} answered with an error, but was recorded as working`,
        detail: `It said: ${shorten(hidden)}`,
        laterSteps: [],
      });
    }
    if (step.error && run.status === "ok") {
      findings.push({
        kind: "ignored_failure",
        level: "problem",
        stepIndex: step.index,
        title: `${quoted(step)} failed, but the run still ended as done`,
        detail: `The person may have been told it worked. The error: ${shorten(step.error)}`,
        laterSteps: [],
      });
    }
  });
  return findings;
}

// ---------- 3. nothing found, answered anyway ----------

function isEmptyResult(output: string) {
  const text = output.trim();
  if (/^(null|none|undefined|\[\]|\{\}|""|no (results?|matches|records?)( found)?\.?|not found\.?)$/i.test(text)) return true;
  const parsed = parseJson(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  const lists = Object.values(parsed).filter(Array.isArray);
  return lists.length === 1 && lists[0].length === 0 && Object.keys(parsed).length <= 3;
}

function findEmptyResults(steps: CheckedStep[]): Finding[] {
  return steps
    .filter((step, position) => {
      if (step.type !== "retrieval" || step.error || !isEmptyResult(step.output)) return false;
      const later = steps.slice(position + 1);
      return later.some((other) => other.type === "llm") && !later.some((other) => other.type === "retrieval" && !other.error && !isEmptyResult(other.output));
    })
    .map((step) => ({
      kind: "empty_result" as const,
      level: "check" as const,
      stepIndex: step.index,
      title: `${quoted(step)} found nothing, and the AI still answered`,
      detail: "Check that the answer says so, and does not fill the gap with a guess.",
      laterSteps: [],
    }));
}

// ---------- 4. numbers that come from nowhere ----------

// Amounts (₹1,800, $12.50, 1800 rupees), percentages and numbers of four digits or more. Small numbers ("3 days") are
// left alone: they are often the company's own wording, and would only make noise.
const MONEY_OR_BIG = /(?:[₹$€£]|\b(?:rs\.?|inr|usd|eur|gbp)\s?)\s?(\d[\d,]*(?:\.\d+)?)|\b(\d[\d,]*(?:\.\d+)?)\s?(?:%|percent\b|rupees\b|dollars\b|euros?\b)|\b(\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d{4,10})\b/gi;
const ANY_NUMBER = /\d[\d,]*(?:\.\d+)?/g;
const toNumber = (text: string) => Number(text.replace(/,/g, ""));
const isYear = (value: number) => Number.isInteger(value) && value >= 1900 && value <= 2100;

function findUnsupportedNumbers(run: CheckedRun, steps: CheckedStep[]): Finding[] {
  const findings: Finding[] = [];
  const known = new Set<number>((run.name.match(ANY_NUMBER) ?? []).map(toNumber));
  const learn = (text: string) => (text.match(ANY_NUMBER) ?? []).forEach((number) => known.add(toNumber(number)));
  const reported = new Set<number>();
  for (const step of steps) {
    learn(step.input);
    if (step.type === "llm" && !step.error && parseJson(step.output) === undefined) {
      // With no numbers in the data at all, this was a general question, and there is nothing to compare with.
      const nothingToCompare = known.size === 0;
      const invented = [...step.output.matchAll(MONEY_OR_BIG)]
        .map((match) => ({ shown: match[0].trim(), value: toNumber(match[1] ?? match[2] ?? match[3]) }))
        // The same number in other units (1800 and 180000 paise, 10% and 0.1) is not a new number.
        .filter(({ value }) => !isYear(value) && !reported.has(value) && ![value, value * 100, value / 100].some((same) => known.has(same)));
      if (!nothingToCompare && invented.length > 0) {
        invented.forEach(({ value }) => reported.add(value));
        const shown = [...new Set(invented.map((item) => item.shown))].slice(0, 3).join(", ");
        findings.push({
          kind: "unsupported_number",
          level: "check",
          stepIndex: step.index,
          title: `The AI wrote ${shown}, which is not in anything it was given`,
          detail: "It may have worked it out from other numbers, or made it up.",
          laterSteps: [],
        });
      }
    }
    learn(step.output);
  }
  return findings;
}

// ---------- 5. loops, cut-off answers and slow steps ----------

const REPEATS = 3;

function findRepeatedCalls(steps: CheckedStep[]): Finding[] {
  const groups = new Map<string, CheckedStep[]>();
  for (const step of steps) {
    const key = `${step.type}\n${step.name}\n${step.input}`;
    groups.set(key, [...(groups.get(key) ?? []), step]);
  }
  return [...groups.values()]
    .filter((group) => group.length >= REPEATS && group[0].input.trim() !== "")
    .map((group) => ({
      kind: "repeated_call" as const,
      level: "check" as const,
      stepIndex: group[0].index,
      title: `${quoted(group[0])} ran ${group.length} times with exactly the same details`,
      detail: "The agent may be stuck in a loop. Each extra call costs time, and AI calls cost money.",
      laterSteps: group.slice(1).map((step) => step.index),
    }));
}

// Our own shortening of very long text must not look like the AI stopping early.
const CUT_BY_US = /\[cut at \d+ KB\]$/;

function findBrokenAnswers(steps: CheckedStep[]): Finding[] {
  return steps
    .filter((step) => step.type === "llm" && !step.error && /^\s*(\{\s*"|\[\s*[{["])/.test(step.output) && !CUT_BY_US.test(step.output) && parseJson(step.output) === undefined)
    .map((step) => ({
      kind: "broken_answer" as const,
      level: "problem" as const,
      stepIndex: step.index,
      title: `The AI's answer in ${quoted(step)} is not complete`,
      detail: "It starts as structured data (JSON) but cannot be read. It was probably cut off by the length limit.",
      laterSteps: [],
    }));
}

const SLOW_MS = 5000;

function findSlowStep(run: CheckedRun, steps: CheckedStep[]): Finding[] {
  const total = Math.max(run.durationMs, steps.reduce((sum, step) => sum + step.durationMs, 0));
  const slowest = steps.reduce<CheckedStep | null>((slow, step) => (!slow || step.durationMs > slow.durationMs ? step : slow), null);
  if (!slowest || steps.length < 2 || slowest.durationMs < SLOW_MS || slowest.durationMs < total * 0.6) return [];
  const seconds = (ms: number) => (ms / 1000).toFixed(1);
  return [
    {
      kind: "slow_step",
      level: "note",
      stepIndex: slowest.index,
      title: `Most of the time went to ${quoted(slowest)}`,
      detail: `It took ${seconds(slowest.durationMs)} of the ${seconds(total)} seconds. To make this run faster, start here.`,
      laterSteps: [],
    },
  ];
}

// ---------- all of them ----------

const LEVEL_ORDER = { problem: 0, check: 1, note: 2 };

/** `steps` in order. In a fork only the AI steps that were asked again are checked: everything else is a copy of the original. */
export function findProblems(run: CheckedRun, steps: CheckedStep[]): Finding[] {
  const isFork = Boolean(run.parentRunId);
  const everything = isFork
    ? [...findUnsupportedNumbers(run, steps), ...findBrokenAnswers(steps)].filter((finding) => steps.find((step) => step.index === finding.stepIndex)?.origin === "rerun")
    : [
        ...findWrongRecord(run, steps),
        ...findErrors(run, steps),
        ...findBrokenAnswers(steps),
        ...findUnsupportedNumbers(run, steps),
        ...findEmptyResults(steps),
        ...findRepeatedCalls(steps),
        ...findSlowStep(run, steps),
      ];
  return everything.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || a.stepIndex - b.stepIndex).slice(0, MAX_FINDINGS);
}

export const countProblems = (findings: Finding[]) => findings.filter((finding) => finding.level !== "note").length;
