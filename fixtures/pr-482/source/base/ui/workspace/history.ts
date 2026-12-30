import type { Reply } from "../../src/api/response";

/** One row of a workflow's history. */
export interface HistoryRow {
	stepId: string;
	text: string;
}

/** The row for a reply the API gave about a step. */
export function rowOf(stepId: string, { code, body }: Reply): HistoryRow {
	return { stepId, text: code === 200 ? `Ended: ${body.status}` : `Failed: ${body.message}` };
}
