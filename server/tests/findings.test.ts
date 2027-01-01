import { CheckedRun, CheckedStep, countProblems, findProblems } from "../src/services/findings/findProblems";
import { recordIdsIn, sameRecord } from "../src/services/findings/recordIds";
import { buildDemoStory, WRONG_RUN_ID } from "../src/services/demo/demoStory";

// The checks for mistakes that raised no error. Each one needs both sides: it finds the mistake, and it stays quiet
// about a run that is fine. A check that cries wolf would teach people to ignore it.

const run = (changes: Partial<CheckedRun> = {}): CheckedRun => ({ name: "Help a customer", status: "ok", durationMs: 1000, ...changes });
const steps = (...list: Partial<CheckedStep>[]): CheckedStep[] => list.map((step, index) => ({ index, type: "tool", name: `step_${index}`, input: "", output: "ok", error: "", durationMs: 100, ...step }));
const kinds = (checkedRun: CheckedRun, list: CheckedStep[]) => findProblems(checkedRun, list).map((finding) => finding.kind);
const prompt = (content: string) => JSON.stringify({ model: "m", messages: [{ role: "user", content }] });

describe("the demo story", () => {
  const story = buildDemoStory("https://agentguard.example.com");
  const check = (id: string) => {
    const found = story.runs.find((item) => item.id === id)!;
    return findProblems({ name: found.name!, status: found.status!, durationMs: found.durationMs! }, story.steps.filter((step) => step.runId === id) as CheckedStep[]);
  };

  it("points at the exact step where the wrong refund began, and the steps that carried it on", () => {
    const findings = check(WRONG_RUN_ID);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ kind: "wrong_record", level: "problem", stepIndex: 0, title: "It asked about order 1042, but got order 1041", laterSteps: [1, 2, 3] });
  });

  it("finds nothing to check in the runs that were right", () => {
    for (const id of ["demo-refund-1041", "demo-order-status", "demo-ticket-summary"]) expect(check(id)).toEqual([]);
    const failed = check("demo-cancel-booking"); // it already shows as failed; only a note about the time is added
    expect(failed).toMatchObject([{ kind: "slow_step", stepIndex: 1 }]);
    expect(countProblems(failed)).toBe(0);
  });
});

describe("the wrong record", () => {
  it("reads record numbers from text and from JSON, and leaves amounts and dates alone", () => {
    expect([...recordIdsIn("Refund order #1042 for customer CU-101, total 1,800 on 2027-01-05")]).toEqual([["order", new Set(["1042"])], ["customer", new Set(["CU-101"])]]);
    expect([...recordIdsIn('{"orderId":1042,"booking_code":"BK-5521","total":1800,"items":[{"invoiceNumber":"77001"}]}')]).toEqual([
      ["order", new Set(["1042"])],
      ["booking", new Set(["BK-5521"])],
      ["invoice", new Set(["77001"])],
    ]);
    expect(sameRecord("1042", "ORD-1042")).toBe(true);
    expect(sameRecord("BK-1042", "CU-1042")).toBe(false);
  });

  it("finds the AI switching to another record by itself", () => {
    const list = steps(
      { type: "llm", name: "plan", input: prompt("Please cancel booking BK-1001."), output: "I will cancel it now." },
      { name: "cancel_booking", input: '{"bookingCode":"BK-1007"}', output: '{"status":"cancelled"}' },
      { name: "send_email", input: "Your booking BK-1007 is cancelled." }
    );
    expect(findProblems(run(), list)).toMatchObject([{ kind: "wrong_record", stepIndex: 1, title: "The request was about booking BK-1001, but this step used booking BK-1007", laterSteps: [2] }]);
  });

  it("stays quiet when a step is meant to return other records, or the request names several", () => {
    expect(kinds(run(), steps({ type: "retrieval", name: "find_related_orders", input: '{"orderId":"1042"}', output: '[{"orderId":"1050"},{"orderId":"1051"}]' }))).toEqual([]);
    expect(kinds(run(), steps({ type: "llm", input: prompt("Compare order 1042 and order 1050"), output: "Order 1050 is bigger." }))).toEqual([]);
    expect(kinds(run(), steps({ type: "retrieval", name: "get_order", input: '{"orderId":"1042"}', output: '{"order":{"id":"ORD-1042"},"customerId":"CU-7001"}' }))).toEqual([]);
  });
});

describe("errors nobody noticed", () => {
  it("finds an answer that says it failed, and a failed step in a run that ended as done", () => {
    for (const output of ['{"success":false,"message":"Card declined"}', '{"error":"no access"}', '{"statusCode":503}', '{"status":"failed"}', "Error: connection refused"]) {
      expect(kinds(run(), steps({ name: "pay", output }))).toEqual(["hidden_error"]);
    }
    expect(kinds(run(), steps({ name: "pay", output: "", error: "Timed out" }))).toEqual(["ignored_failure"]);
  });

  it("stays quiet when it was tried again and worked, and about answers that only mention errors", () => {
    expect(kinds(run(), steps({ name: "pay", error: "Timed out", output: "" }, { name: "pay", output: '{"success":true}' }))).toEqual([]);
    for (const output of ['{"error":null,"success":true}', '{"errors":[],"ok":true}', "0 errors found", '{"status":"ok"}']) expect(kinds(run(), steps({ output }))).toEqual([]);
    // A run that already shows as failed does not need to be told so.
    expect(kinds(run({ status: "failed" }), steps({ name: "pay", output: "", error: "Timed out" }))).toEqual([]);
  });
});

describe("the AI's answer", () => {
  const ask = (data: string, output: string) => steps({ type: "retrieval", name: "get_order", output: data }, { type: "llm", name: "answer", input: prompt("Answer the customer."), output });

  it("finds an amount that is nowhere in the data", () => {
    const [finding] = findProblems(run(), ask('{"total":1800}', "Your refund is ₹2,800 and you also get 15% off."));
    expect(finding).toMatchObject({ kind: "unsupported_number", level: "check", stepIndex: 1, title: expect.stringContaining("₹2,800, 15%") });
  });

  it("knows the same number in another form, and ignores small numbers, years and general questions", () => {
    expect(kinds(run(), ask('{"total":1800,"amountPaise":250000,"rate":0.1}', "₹1,800, then ₹2,500, with 10% off, in 3 to 5 days, before 2028."))).toEqual([]);
    expect(kinds(run(), steps({ type: "llm", input: prompt("How tall is Everest?"), output: "8,849 metres." }))).toEqual([]);
  });

  it("finds structured data that stops in the middle, but not text we shortened ourselves", () => {
    expect(kinds(run(), steps({ type: "llm", output: '{"intent":"cancel","bookingId":"BK-' }))).toEqual(["broken_answer"]);
    expect(kinds(run(), steps({ type: "llm", output: '{"intent":"can… [cut at 32 KB]' }))).toEqual([]);
    expect(kinds(run(), steps({ type: "llm", output: "[Name], thank you for writing." }))).toEqual([]);
  });

  it("finds an answer built on an empty lookup, unless another lookup found something", () => {
    const answer = { type: "llm", name: "answer", output: "All good." };
    expect(kinds(run(), steps({ type: "retrieval", output: '{"results":[]}' }, answer))).toEqual(["empty_result"]);
    expect(kinds(run(), steps({ type: "retrieval", output: "[]" }, { type: "retrieval", output: '[{"name":"Asha"}]' }, answer))).toEqual([]);
  });
});

describe("loops, slow steps and forks", () => {
  it("finds the same call three times, not twice and not with other details", () => {
    const call = { name: "search", input: '{"q":"goa"}' };
    expect(findProblems(run(), steps(call, call, call))).toMatchObject([{ kind: "repeated_call", stepIndex: 0, laterSteps: [1, 2] }]);
    expect(kinds(run(), steps(call, call, { ...call, input: '{"q":"coorg"}' }))).toEqual([]);
  });

  it("checks only what the AI said again in a fork, because the rest is a copy", () => {
    const list = steps(
      { type: "retrieval", name: "find_order", input: "order 1042", output: '{"orderId":"1041","total":1800}', origin: "copied" },
      { type: "llm", name: "answer", input: prompt("Order 1042, total 2400"), output: "You get ₹2,400 back.", origin: "rerun" }
    );
    expect(kinds(run({ parentRunId: "abc" }), list)).toEqual([]);
    list[1].output = "You get ₹9,900 back.";
    expect(kinds(run({ parentRunId: "abc" }), list)).toEqual(["unsupported_number"]);
  });

  it("handles a big run quickly", () => {
    const big = steps(...Array.from({ length: 200 }, (_, index) => ({ type: index % 2 ? "llm" : "tool", name: `s${index}`, input: `order 1042 ${"1 a, ".repeat(6000)}`, output: "1,234 ".repeat(5000) })));
    const started = Date.now();
    findProblems(run(), big);
    expect(Date.now() - started).toBeLessThan(5000);
  });
});
