import type {
	Anchor,
	CheckRun,
	Evidence,
	FileChange,
	ReviewEvent,
	ReviewMark,
	ReviewMarkEvent,
	SnapshotManifest,
} from "@mergemap/contracts";

import { blobsOf, resolveAnchors } from "./anchors";
import { carryMarks } from "./carry";
import type { CarriedContent, ReopenReason } from "./carry";
import { reopenedFindings } from "./checks";
import type { ReopenedFinding } from "./checks";
import { pathOf } from "./comparison";
import { splitLines } from "./digest";
import { linesIn } from "./lines";
import type { FileLines } from "./lines";
import { isActive } from "./marks";
import { notesOf } from "./notes";
import type { ReviewComment, ReviewDecision } from "./notes";
import { byCodePoint } from "./order";
import type { MarkScope } from "./ports";
import { ruleVersions } from "./rules";
import { followedFiles, knownPathOf } from "./same-files";

/** What a comparison holds that earlier work is compared by. */
export interface ReviewedContent extends CarriedContent {
	manifest: SnapshotManifest;
	evidence: Array<Evidence>;
	/** Null when nobody could read them. */
	checks: Array<CheckRun> | null;
}

/** What a host has saved of a review that moved on, as it was. */
export interface HeldEarlier {
	latest: ReviewedContent;
	/** Oldest first, without the latest. `content` is missing when it can't be read any more. */
	earlier: Array<{ comparisonId: string; head?: string; content?: ReviewedContent }>;
	/** The viewer's marks on every comparison. */
	marks: Array<ReviewMark>;
	/** The events on every comparison, in the order that counts. */
	events: Array<ReviewEvent>;
	/** The text of a blob, and only of one that the manifest of that comparison names. */
	text(comparisonId: string, blob: string): Promise<string | undefined>;
}

/** The comparison that something was done on. */
export interface MadeOn {
	comparisonId: string;
	head?: string;
}

/** A file to read again: the viewer reviewed it on an earlier comparison, and their mark isn't here. */
export interface EarlierFile {
	/** Its path where it was reviewed. */
	path: string;
	/** The file in the latest comparison. Missing for `not-listed` only. */
	fileId?: string;
	/** What's true of the two comparisons, whatever the ones between them had. */
	reason: ReopenReason | "renamed" | "returned";
	/** The comparison that was reviewed. */
	on: MadeOn;
}

export interface EarlierComment {
	comment: ReviewComment;
	on: MadeOn;
	/** Its file's path there. */
	path?: string;
	/** The lines it was written for. */
	code?: FileLines;
	/** The file in the latest comparison. */
	fileId?: string;
	/** Where its place is now. Missing, the comment is outdated. */
	now?: Anchor;
}

/** A finding that the latest comparison doesn't have. */
export interface EarlierFinding {
	evidence: Evidence;
	on: MadeOn;
	/** What the viewer's last action on it was. A changed check in `rechecked` wins over it. */
	isResolved: boolean;
	/** The files it cites, as that comparison has them. */
	files: Pick<SnapshotManifest, "files" | "unchangedFiles">;
}

/** What one viewer did on the earlier comparisons of a review, as it stands on the latest one. */
export interface EarlierWork {
	/** The latest comparison, which all of it is about. */
	comparisonId: string;
	reopened: Array<EarlierFile>;
	/** Whether the viewer marked a file whose name was withheld, which can't be followed. */
	hasWithheld: boolean;
	/** The comparisons with marks of theirs that can't be compared, since they can't be read. */
	unread: Array<MadeOn>;
	comments: Array<EarlierComment>;
	/** The latest first. */
	findings: Array<EarlierFinding>;
	/** The findings that the latest comparison still has, and where the viewer resolved them. */
	resolved: Array<{ evidenceId: string; on: MadeOn }>;
	/** Each finding of the two lists above that was resolved, and whose check says something else now. */
	rechecked: Array<ReopenedFinding & { on: MadeOn }>;
	/** The viewer's last decision, while they made none on the latest comparison. */
	decision?: ReviewDecision & { on: MadeOn };
}

/** A comparison from before the latest, with the latest one's ID for each of its files. */
interface Earlier {
	on: MadeOn;
	content?: ReviewedContent;
	followed: Record<string, string>;
}

/** The place of an entry that no event tells of, from an old log: before all the others. */
const BEFORE_ALL = -1;

/** The viewer's part of what a host has. */
interface Own {
	latest: ReviewedContent;
	/** Oldest first. */
	earlier: Array<Earlier>;
	marks: Array<ReviewMark>;
	events: Array<ReviewEvent>;
	text: HeldEarlier["text"];
}

/** Whether a newer comparison has the mark, as `carryMarks` wrote it there. */
const isCarried = ({ operationId, patchDigest }: ReviewMark, newer: Array<ReviewMark>): boolean =>
	newer.some(
		(mark) =>
			mark.patchDigest === patchDigest &&
			mark.history.some((entry) => entry.operationId === operationId),
	);

/** The comparisons whose marks can't be compared with anything. */
function unreadOf({ latest, earlier, marks }: Own): Array<MadeOn> {
	const ids = [...earlier.map(({ on }) => on.comparisonId), latest.manifest.comparison.id];
	return earlier.flatMap(({ on, content }, index) => {
		const newerIds = new Set(ids.slice(index + 1));
		const newer = marks.filter((mark) => newerIds.has(mark.comparisonId));
		const isLeft = (mark: ReviewMark) =>
			mark.comparisonId === on.comparisonId && isActive(mark) && !isCarried(mark, newer);
		return content === undefined && marks.some(isLeft) ? [on] : [];
	});
}

/** A file as the viewer last reviewed it. */
interface ReviewedFile {
	/** What it goes by on every comparison, as `keyOf` has it. */
	key: string;
	from: Earlier & { content: ReviewedContent };
	file: FileChange;
	path: string;
	mark: ReviewMark;
	/** The place among the events of the entry that made the mark. */
	place: number;
}

/** Each file that an earlier comparison has an active mark of, once, as it was marked last. */
function reviewedFiles({ earlier, marks }: Own, placeOf: (entry: ReviewMarkEvent) => number) {
	const files = new Map<string, ReviewedFile>();
	let hasWithheld = false;
	for (const { on, content, followed } of earlier) {
		const changed = new Map(content?.manifest.files.map((file) => [file.fileId, file]));
		for (const mark of marks) {
			const file = changed.get(mark.fileId);
			const entry = mark.history.at(-1);
			const isHere = mark.comparisonId === on.comparisonId && entry?.kind === "marked";
			if (content === undefined || file === undefined || !isHere) {
				continue;
			}
			const path = knownPathOf(file);
			if (path === undefined) {
				hasWithheld = true;
				continue;
			}
			const key = keyOf(followed[file.fileId], path);
			const place = placeOf(entry);
			// A carried mark has the same place, so the newer comparison of the two is the one.
			if (place >= (files.get(key)?.place ?? BEFORE_ALL)) {
				files.set(key, { key, from: { on, content, followed }, file, path, mark, place });
			}
		}
	}
	return { files, hasWithheld };
}

/** What one file goes by on every comparison: the latest's ID, or else its path where it's known. */
const keyOf = (latestId: string | undefined, path: string): string =>
	latestId === undefined ? `path ${path}` : `file ${latestId}`;

/** What `keyOf` gives each changed file of a comparison whose name is known, by its ID there. */
const keysOf = (
	files: Array<FileChange>,
	latestIdOf: (file: FileChange) => string | undefined,
): Map<string, string> =>
	new Map(
		files.flatMap((file) => {
			const path = knownPathOf(file);
			return path === undefined ? [] : [[file.fileId, keyOf(latestIdOf(file), path)] as const];
		}),
	);

/** The place of the last entry that took each file's mark off, by what `keyOf` gives the file. */
function lastUnmarks(
	{ latest, earlier, marks, events }: Own,
	placeOf: (entry: Pick<ReviewMarkEvent, "operationId">) => number,
): Map<string, number> {
	const keys = new Map([
		[latest.manifest.comparison.id, keysOf(latest.manifest.files, ({ fileId }) => fileId)],
		...earlier.map(
			({ on, content, followed }) =>
				[
					on.comparisonId,
					keysOf(content?.manifest.files ?? [], ({ fileId }) => followed[fileId]),
				] as const,
		),
	]);
	const last = new Map<string, number>();
	const take = (
		{ comparisonId, fileId }: { comparisonId: string; fileId: string },
		entry: Pick<ReviewMarkEvent, "operationId">,
	) => {
		const key = keys.get(comparisonId)?.get(fileId);
		if (key !== undefined) {
			last.set(key, Math.max(placeOf(entry), last.get(key) ?? BEFORE_ALL));
		}
	};
	for (const mark of marks) {
		for (const entry of mark.history) {
			if (entry.kind === "unmarked") {
				take(mark, entry);
			}
		}
	}
	// One that found no mark counts too, as it does when marks are carried.
	for (const { action, comparisonId, operationId } of events) {
		if (action.kind === "unmark-file") {
			take({ comparisonId, fileId: action.fileId }, { operationId });
		}
	}
	return last;
}

/** Why each file of one comparison, which the latest lists under the same path, reopened. */
async function reasonsFrom(
	scope: Pick<MarkScope, "reviewId" | "reviewerId">,
	latest: ReviewedContent,
	{ content }: ReviewedFile["from"],
	reviewed: Array<ReviewedFile>,
): Promise<Map<string, ReopenReason>> {
	const marks = reviewed.map(({ mark }) => mark);
	const { reopened } = await carryMarks(
		scope,
		content,
		latest,
		// Each mark by itself, since what was done before and after it is taken care of.
		{ marks, events: [], latestFileId: () => undefined },
		ruleVersions,
	);
	return new Map(reopened.map(({ fileId, reason }) => [fileId, reason]));
}

/** The files that the viewer reviewed, and has to read again. */
async function reopenedIn(
	scope: Pick<MarkScope, "reviewId" | "reviewerId">,
	own: Own,
): Promise<Pick<EarlierWork, "reopened" | "hasWithheld">> {
	const { latest, marks, events } = own;
	const places = new Map(events.map(({ operationId }, place) => [operationId, place]));
	const placeOf = ({ operationId }: Pick<ReviewMarkEvent, "operationId">): number =>
		places.get(operationId) ?? BEFORE_ALL;
	const { files, hasWithheld } = reviewedFiles(own, placeOf);
	const unmarks = lastUnmarks(own, placeOf);
	const marked = new Set(
		marks.flatMap((mark) =>
			mark.comparisonId === latest.manifest.comparison.id && isActive(mark) ? [mark.fileId] : [],
		),
	);
	const listed = new Map(latest.manifest.files.map((file) => [file.fileId, pathOf(file)]));

	const reopened: Array<EarlierFile> = [];
	const samePath = new Map<string, Array<ReviewedFile>>();
	for (const reviewed of files.values()) {
		const { key, from, file, path, place } = reviewed;
		const { on } = from;
		const fileId = from.followed[file.fileId];
		if ((unmarks.get(key) ?? -Infinity) >= place) {
			continue;
		}
		if (fileId === undefined) {
			reopened.push({ path, reason: "not-listed", on });
		} else if (marked.has(fileId)) {
			continue;
		} else if (listed.get(fileId) === path) {
			samePath.set(on.comparisonId, [...(samePath.get(on.comparisonId) ?? []), reviewed]);
		} else {
			reopened.push({ path, fileId, reason: "renamed", on });
		}
	}
	for (const reviewed of samePath.values()) {
		const [first] = reviewed;
		const reasons = first && (await reasonsFrom(scope, latest, first.from, reviewed));
		for (const { from, file, path } of reviewed) {
			const reason = reasons?.get(file.fileId) ?? "returned";
			reopened.push({ path, fileId: from.followed[file.fileId], reason, on: from.on });
		}
	}
	return { reopened: reopened.sort((a, b) => byCodePoint(a.path, b.path)), hasWithheld };
}

/** What a place of an earlier comparison is on the latest one. */
type Placed = Pick<EarlierComment, "code" | "now">;

/** Where some anchors on one text, and so on one side of one file, are on the latest comparison. */
async function placedOn(
	from: MadeOn,
	latest: SnapshotManifest,
	latestFileId: string | undefined,
	anchors: [Anchor, ...Array<Anchor>],
	text: HeldEarlier["text"],
): Promise<Array<Placed>> {
	const { blob, target } = anchors[0];
	const blobs = latestFileId === undefined ? undefined : blobsOf(latest, latestFileId);
	const isOnFile = target.kind === "file";
	const latestBlob = isOnFile ? (blobs?.new ?? blobs?.old) : blobs?.[target.side];
	// A whole file is where it was, whatever its text.
	const was = isOnFile ? "" : await text(from.comparisonId, blob);
	if (was === undefined) {
		return anchors.map(() => ({}));
	}
	const readLatest = async () =>
		isOnFile || latestBlob === blob ? was : text(latest.comparison.id, latestBlob ?? "");
	const now = latestBlob ? await readLatest() : undefined;
	const resolved =
		latestBlob && now !== undefined
			? await resolveAnchors(anchors, splitLines(was), { id: latestBlob, lines: splitLines(now) })
			: [];
	return anchors.map((anchor, index) => {
		const place = resolved[index];
		const isHere = place?.state === "current" && latestFileId !== undefined;
		return {
			...(anchor.target.kind === "lines" && { code: linesIn(was, anchor.target) }),
			...(isHere && {
				now: { ...place, comparisonId: latest.comparison.id, fileId: latestFileId },
			}),
		};
	});
}

/** The viewer's comments on one comparison, each with its place on the latest one. */
async function commentsFrom(
	{ on, content, followed }: Earlier,
	{ latest, events, text }: Own,
): Promise<Array<EarlierComment>> {
	const { comments } = notesOf(
		events.filter(({ comparisonId }) => comparisonId === on.comparisonId),
	);
	if (content === undefined) {
		return comments.map((comment) => ({ comment, on }));
	}
	// The anchors on one text go together, so it's asked for once and each of its places hashed once.
	const groups = new Map<string, [Anchor, ...Array<Anchor>]>();
	for (const { anchor } of comments) {
		const { fileId, blob, target } = anchor;
		const key = JSON.stringify([fileId, blob, target.kind === "file" ? null : target.side]);
		const group = groups.get(key);
		if (group === undefined) {
			groups.set(key, [anchor]);
		} else {
			group.push(anchor);
		}
	}
	const placed = new Map<Anchor, Placed>();
	for (const anchors of groups.values()) {
		const latestFileId = followed[anchors[0].fileId];
		const places = await placedOn(on, latest.manifest, latestFileId, anchors, text);
		for (const [index, anchor] of anchors.entries()) {
			placed.set(anchor, places[index] ?? {});
		}
	}
	const { files, unchangedFiles } = content.manifest;
	const paths = new Map([
		...files.map((file) => [file.fileId, pathOf(file)] as const),
		...unchangedFiles.map(({ fileId, path }) => [fileId, path] as const),
	]);
	return comments.map((comment) => {
		const { fileId } = comment.anchor;
		const place = placed.get(comment.anchor);
		return { comment, on, path: paths.get(fileId), fileId: followed[fileId], ...place };
	});
}

/** The findings of the earlier comparisons, by what the viewer did with them and what came of them. */
function findingsIn({
	latest,
	earlier,
	events,
}: Own): Pick<EarlierWork, "findings" | "resolved" | "rechecked"> {
	/** Where the viewer resolved each finding, when that was the last thing they did with it. */
	const resolvedOn = new Map<string, string>();
	for (const { action, comparisonId } of events) {
		if (action.kind === "resolve-finding") {
			resolvedOn.set(action.evidenceId, comparisonId);
		} else if (action.kind === "reopen-finding") {
			resolvedOn.delete(action.evidenceId);
		}
	}

	const inLatest = new Set(latest.evidence.map(({ id }) => id));
	const known = new Set(inLatest);
	const findings: Array<EarlierFinding> = [];
	const resolved: EarlierWork["resolved"] = [];
	const rechecked: EarlierWork["rechecked"] = [];
	for (const { on, content } of [...earlier].reverse()) {
		const ids = [...resolvedOn].flatMap(([id, where]) => (where === on.comparisonId ? [id] : []));
		resolved.push(
			...ids.flatMap((evidenceId) => (inLatest.has(evidenceId) ? [{ evidenceId, on }] : [])),
		);
		if (content === undefined) {
			continue;
		}
		if (content.checks !== null && latest.checks !== null) {
			const changed = reopenedFindings(ids, content.checks, latest.checks);
			rechecked.push(...changed.map((finding) => ({ ...finding, on })));
		}
		const { files, unchangedFiles } = content.manifest;
		for (const evidence of content.evidence) {
			if (known.has(evidence.id)) {
				continue;
			}
			known.add(evidence.id);
			const cited = new Set(evidence.anchors.map(({ fileId }) => fileId));
			findings.push({
				evidence,
				on,
				isResolved: resolvedOn.has(evidence.id),
				files: {
					files: files.filter(({ fileId }) => cited.has(fileId)),
					unchangedFiles: unchangedFiles.filter(({ fileId }) => cited.has(fileId)),
				},
			});
		}
	}
	return { findings, resolved, rechecked };
}

/** The viewer's last decision, unless they decided on the latest comparison. */
function decisionIn({ latest, earlier, events }: Own): EarlierWork["decision"] {
	const decided = events.filter(({ action }) => action.kind === "decide");
	const last = decided.at(-1);
	const latestId = latest.manifest.comparison.id;
	const from = earlier.find(({ on }) => on.comparisonId === last?.comparisonId);
	const { decision } = notesOf(last === undefined ? [] : [last]);
	return from === undefined ||
		decision === undefined ||
		decided.some(({ comparisonId }) => comparisonId === latestId)
		? undefined
		: { ...decision, on: from.on };
}

/**
 * Works out what a viewer's work on the earlier comparisons of a review comes to on the latest one:
 * which files they have to read again and why, where their comments go, which findings went away or
 * open again, and the decision that they have to make again. It saves nothing, and every host and
 * every screen take it from here.
 */
export async function earlierWork(
	scope: Pick<MarkScope, "reviewId" | "reviewerId">,
	{ latest, earlier, marks, events, text }: HeldEarlier,
): Promise<EarlierWork> {
	const { reviewId, reviewerId } = scope;
	const comparisonId = latest.manifest.comparison.id;
	// The review can have been moved on to a comparison that the host doesn't have yet.
	const known = new Set([comparisonId, ...earlier.map((before) => before.comparisonId)]);
	const own: Own = {
		latest,
		earlier: earlier.map(({ comparisonId: id, head, content }) => ({
			on: { comparisonId: id, head: head ?? content?.manifest.comparison.head },
			content,
			followed: content === undefined ? {} : followedFiles(content.manifest, latest.manifest),
		})),
		marks: marks.filter((mark) => mark.reviewId === reviewId && mark.reviewerId === reviewerId),
		events: events.filter(
			(event) =>
				event.reviewId === reviewId &&
				event.actorId === reviewerId &&
				known.has(event.comparisonId),
		),
		text,
	};
	const comments: Array<EarlierComment> = [];
	for (const from of own.earlier) {
		comments.push(...(await commentsFrom(from, own)));
	}
	return {
		comparisonId,
		...(await reopenedIn(scope, own)),
		unread: unreadOf(own),
		comments,
		...findingsIn(own),
		decision: decisionIn(own),
	};
}
