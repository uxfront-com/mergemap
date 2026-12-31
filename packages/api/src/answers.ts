import type { ReviewEvent, ReviewMark } from "@mergemap/contracts";
import type { ReviewComment, ReviewDecision } from "@mergemap/review";

import type { ReviewContent } from "./host";

/** What `GET /reviews/{id}` answers. The marks and the notes are on the manifest's comparison. */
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
	/** The sequence of the review's last event, or 0. */
	cursor: number;
}

/** What `GET /snapshots/{id}/files/{id}/lines` answers. */
export interface LinesAnswer {
	/** The number of the first one, from 1. */
	firstLine: number;
	/** Each with the `\n` it ends in, as a patch has them. */
	lines: Array<string>;
}

/** What `POST /reviews/{id}/events` answers, to a repeat too. */
export interface EventAnswer {
	event: ReviewEvent;
	/** The marks the event wrote, as they are now. */
	marks: Array<ReviewMark>;
}

/** What `GET /reviews/{id}/events` answers. */
export interface EventsAnswer {
	/** The events after the cursor, by sequence. */
	events: Array<ReviewEvent>;
	/** Where to read on from. */
	cursor: number;
}
