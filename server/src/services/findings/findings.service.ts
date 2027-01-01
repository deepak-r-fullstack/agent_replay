import { Types } from "mongoose";
import { MAX_CHECKED_STEPS } from "../../constants";
import { Run, RunDoc } from "../../models/run.model";
import { Step } from "../../models/step.model";
import { logger, serializeError } from "../../utils/logger";
import { CheckedStep, countProblems, findProblems } from "./findProblems";

// Reads a run's text and runs the checks in findProblems.ts. The number of problems is kept on the run, so the runs list
// can show which runs need a look; the findings themselves are worked out again each time a person opens the run.

async function loadAndCheck(run: RunDoc) {
  const steps = await Step.find({ runId: run._id }).sort({ index: 1 }).limit(MAX_CHECKED_STEPS).select("index type name input output error durationMs origin").lean<CheckedStep[]>();
  return { findings: findProblems(run, steps), checkedSteps: steps.length };
}

// Returns null when the run is not found in this workspace.
export async function getRunFindings(workspaceId: Types.ObjectId, runId: string) {
  const run = await Run.findOne({ _id: runId, workspaceId }).lean<RunDoc>();
  return run && loadAndCheck(run);
}

/** Called when runs were recorded or forked. Only finished runs are counted. A problem here never fails the recording. */
export async function refreshProblemCounts(runIds: Types.ObjectId[]) {
  try {
    for (const run of await Run.find({ _id: { $in: runIds }, status: { $ne: "running" } }).lean<RunDoc[]>()) {
      const { findings } = await loadAndCheck(run);
      await Run.updateOne({ _id: run._id }, { $set: { problemCount: countProblems(findings) } }, { timestamps: false });
    }
  } catch (err) {
    logger.error("checking runs for hidden mistakes failed", { runs: runIds.length, ...serializeError(err) });
  }
}
