import type { ReviewEvent, ReviewMark } from "@mergemap/contracts";
import type { EarlierWork, FileLines, ReviewComment, ReviewDecision } from "@mergemap/review";

import type { ReviewContent } from "./host";

/** What `GET /reviews/{id}` answers. The marks and the notes are on the comparison that was asked for. */
export interface ReviewAnswer extends ReviewContent {
	id: string;
	/** Who the server says is reading, whose marks and decision these are. */
	viewerId: string;
	marks: Array<ReviewMark>;
	/** Every reviewer's comments. */
	comments: Array<ReviewComment>;
	/** The viewer's own decision. */
	decision?: ReviewDecision;
	/** The IDs of the evidence that the viewer resolved, and didn't open again. */
	resolvedFindings: Array<string>;
	/** The highest sequence of the review's events, or 0. */
	cursor: number;
}

/** What `GET /reviews/{id}/earlier` answers: the viewer's own work, as it is on the latest comparison. */
export type EarlierAnswer = EarlierWork;

/** What `GET /snapshots/{id}/files/{id}/lines` answers. */
export type LinesAnswer = FileLines;

/** What `POST /reviews/{id}/events` answers, to a repeat too. */
export interface EventAnswer {
	event: ReviewEvent;
	/** The marks the event wrote, as they are now. */
	marks: Array<ReviewMark>;
}

/** What `GET /reviews/{id}/events` answers. */
export interface EventsAnswer {
	/** The events after the cursor, in the order that counts for what they add up to. */
	events: Array<ReviewEvent>;
	/** Where to read on from. */
	cursor: number;
}
