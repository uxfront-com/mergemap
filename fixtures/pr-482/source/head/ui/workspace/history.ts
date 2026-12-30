import type { Reply } from "../../src/api/response";

/** One row of a workflow's history. */
export interface HistoryRow {
	stepId: string;
	text: string;
}

const seconds = (milliseconds: number): string => `${(milliseconds / 1000).toFixed(1)} s`;

/** What a reply says about a step, in words. */
function textOf({ code, body }: Reply): string {
	if (code === 202) {
		return `Failed, and runs again in ${seconds(Number(body.after))}`;
	}
	return code === 200 ? `Ended: ${body.status}` : `Failed: ${body.message}`;
}

/** The row for a reply the API gave about a step. */
export function rowOf(stepId: string, reply: Reply): HistoryRow {
	return { stepId, text: textOf(reply) };
}
