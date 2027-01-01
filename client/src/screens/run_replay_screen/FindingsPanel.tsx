import { GitFork, SearchCheck } from "lucide-react";
import { DisplayButton } from "components/display_components";
import { plural } from "utils/helper_functions/format";
import { Finding, RunFindings, StepOutline } from "utils/types";

interface FindingsPanelProps {
  result: RunFindings;
  steps: StepOutline[];
  isFork: boolean;
  onShow: (index: number) => void;
  onTryFix?: (index: number) => void; // not given to people who may only look
}

const stepNumbers = (indexes: number[]) => {
  const numbers = indexes.map((index) => index + 1);
  return numbers.length === 1 ? `step ${numbers[0]}` : `steps ${numbers.slice(0, -1).join(", ")} and ${numbers[numbers.length - 1]}`;
};

// "Did anything go wrong without an error?" The mistakes that hide in a run that looks fine.
export const FindingsPanel = ({ result, steps, isFork, onShow, onTryFix }: FindingsPanelProps) => {
  const serious = result.findings.filter((finding) => finding.level !== "note");

  if (result.findings.length === 0) {
    return (
      <p className="mb-4 flex items-start gap-2 text-sm text-ink-soft" role="status">
        <SearchCheck className="mt-0.5 h-4 w-4 shrink-0 text-done" aria-hidden />
        <span>
          {isFork ? "The new AI answers were checked" : `${plural(result.checkedSteps, "step")} checked`} for hidden mistakes, and none were found. These are simple checks, so they can still miss something.
        </span>
      </p>
    );
  }

  // The first AI step that worked with the wrong information: changing its question is the quickest way to test a fix.
  const stepToFix = (finding: Finding) => [finding.stepIndex, ...finding.laterSteps].find((index) => steps.find((step) => step.index === index)?.type === "llm");

  return (
    <section className={`mb-4 rounded-lg border px-4 py-4 ${serious.length > 0 ? "border-waiting/40 bg-waiting-tint/50" : "border-line bg-sheet"}`} aria-label="Hidden mistakes">
      <h2 className="flex items-center gap-2 font-semibold">
        <SearchCheck className={`h-5 w-5 shrink-0 ${serious.length > 0 ? "text-waiting" : "text-ink-faint"}`} aria-hidden />
        {serious.length > 0 ? `Worth checking: ${plural(serious.length, "possible mistake")}` : "No hidden mistakes, but good to know"}
      </h2>
      <ul className="mt-3 flex flex-col gap-3">
        {result.findings.map((finding) => {
          const fixable = finding.kind === "wrong_record" || finding.kind === "unsupported_number" ? stepToFix(finding) : undefined;
          return (
            <li key={`${finding.kind}-${finding.stepIndex}`} className="rounded-md border border-line bg-sheet px-4 py-3">
              <p className="font-medium">{finding.title}</p>
              <p className="mt-1 text-sm text-ink-soft">
                {finding.detail}
                {finding.laterSteps.length > 0 && ` After that, ${stepNumbers(finding.laterSteps)} did the same.`}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <DisplayButton onClick={() => onShow(finding.stepIndex)}>Show step {finding.stepIndex + 1}</DisplayButton>
                {onTryFix && !isFork && fixable !== undefined && (
                  <DisplayButton icon={<GitFork className="h-4 w-4" aria-hidden />} onClick={() => onTryFix(fixable)}>
                    Try a fix from step {fixable + 1}
                  </DisplayButton>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-xs text-ink-soft">Found by simple rules, not by AI. They can be wrong, and nothing in the run was changed.</p>
    </section>
  );
};
