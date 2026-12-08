import type { Plan } from "../contracts/plan.ts";
import type { Result } from "../contracts/result.ts";
import { summarizeResult } from "../contracts/summary.ts";
import { encodePlan, encodeResult } from "../contracts/wire.ts";

/** The normalized lossless result, and nothing else, so stdout stays machine-readable. */
export const renderJson = (result: Result): string =>
  JSON.stringify(encodeResult(result), null, 2);

/** The normalized lossless plan as wire schema 8. */
export const renderPlanJson = (plan: Plan): string =>
  JSON.stringify(encodePlan(plan), null, 2);

/** Bounded check summary for `rope check --summary --json`. */
export const renderSummaryJson = (result: Result): string =>
  JSON.stringify(summarizeResult(result), null, 2);
