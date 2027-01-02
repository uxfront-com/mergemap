import type {
	Anchor,
	BehaviorChange,
	CheckRun,
	Evidence,
	FileChange,
	ReviewAction,
	ReviewEvent,
	ReviewMark,
} from "@mergemap/contracts";
import { expect, test } from "vitest";

import { anchorAt } from "./anchors";
import { behaviorAround } from "./behavior";
import { behaviorDigest } from "./digest";
import { earlierWork } from "./earlier";
import type { HeldEarlier, ReviewedContent } from "./earlier";
import { markFile, unmarkFile } from "./marks";
import { memoryMarkStore } from "./memory";
import { standIns } from "./stand-ins";
import { blobId, comparison, digestOf, fileChange } from "./test-support";

const reviewer = { reviewId: "rev_1", reviewerId: "user_1" };

/** One comparison of the review. Its head is its ID's digit. */
function contentOf(
	id: string,
	files: Array<FileChange>,
	about: Partial<Omit<ReviewedContent, "manifest">> = {},
): ReviewedContent {
	return {
		manifest: {
			schemaVersion: comparison.schemaVersion,
			snapshotId: `snap_${id}`,
			comparison: { ...comparison, id, head: id.slice(-1).repeat(40) },
			analyzers: [],
			systems: [],
			subsystems: [],
			ownership: { base: { source: "directories" }, head: { source: "directories" } },
			files,
			unchangedFiles: [],
			edges: [],
			coverage: [],
			evidenceIds: [],
		},
		behaviorChanges: [],
		patterns: [],
		evidence: [],
		checks: null,
		...about,
	};
}
const on = (id: string) => ({ comparisonId: id, head: id.slice(-1).repeat(40) });

/** A review that goes from one comparison to the next, with nothing carried unless a test says so. */
function reviewOf(...contents: Array<ReviewedContent>) {
	const store = memoryMarkStore();
	const events: Array<ReviewEvent> = [];
	const texts: Record<string, string> = {};
	const asked: Array<string> = [];
	const unreadable = new Set<string>();
	const contentAt = (id: string) =>
		contents.find(({ manifest }) => manifest.comparison.id === id) ?? expect.fail(id);
	const act = (comparisonId: string, action: ReviewAction, actorId = reviewer.reviewerId) => {
		const operationId = `op_${events.length + 1}`;
		const at = "2026-01-05T10:00:00Z";
		const { reviewId } = reviewer;
		events.push({
			sequence: events.length + 1,
			operationId,
			snapshotId: `snap_${comparisonId}`,
			action,
			actorId,
			reviewId,
			comparisonId,
			at,
		});
		return { reviewId, reviewerId: actorId, actorId, operationId, at };
	};
	const text = async (_comparisonId: string, blob: string) => {
		asked.push(blob);
		return texts[blob];
	};
	return {
		texts,
		asked,
		act,
		lose: (comparisonId: string) => void unreadable.add(comparisonId),
		async mark(comparisonId: string, fileId: string, actorId?: string): Promise<ReviewMark> {
			const content = contentAt(comparisonId);
			const file = content.manifest.files.find((changed) => changed.fileId === fileId);
			if (file === undefined) {
				throw new Error(`${comparisonId} has no ${fileId}.`);
			}
			const contextDigest = await behaviorDigest(behaviorAround(content, file));
			const by = act(comparisonId, { kind: "mark-file", fileId, contextDigest }, actorId);
			return markFile({ ...by, contextDigest }, file, comparisonId, store);
		},
		async unmark(
			comparisonId: string,
			fileId: string,
			action: ReviewAction = { kind: "unmark-file", fileId },
		): Promise<void> {
			const by = act(comparisonId, action);
			await unmarkFile({ ...by, comparisonId, fileId }, store);
		},
		/** Puts a mark on another comparison, as it is when it carries. */
		carry: (mark: ReviewMark, comparisonId: string) =>
			store.transaction({ ...reviewer, comparisonId }, (marks) =>
				marks.put([{ ...mark, comparisonId }]),
			),
		async comment(comparisonId: string, fileId: string, line?: number, actorId?: string) {
			const source = { text: async (blob: string) => texts[blob] };
			const at = line === undefined ? undefined : ({ side: "new", number: line } as const);
			const made = await anchorAt(contentAt(comparisonId).manifest, source, fileId, at);
			if (!made.ok) {
				throw new Error(`There's no ${made.missing}.`);
			}
			const commentId = `comment_${events.length + 1}`;
			const { anchor } = made;
			act(comparisonId, { kind: "add-comment", commentId, anchor, body: "Why?" }, actorId);
			return anchor;
		},
		work({ reviewId = reviewer.reviewId, hasHeads = true } = {}) {
			const [latest] = contents.slice(-1);
			if (latest === undefined) {
				throw new Error("The review has no comparison.");
			}
			const held: HeldEarlier = {
				latest,
				earlier: contents.slice(0, -1).map((content) => {
					const { id, head } = content.manifest.comparison;
					return {
						comparisonId: id,
						...(hasHeads && { head }),
						...(!unreadable.has(id) && { content }),
					};
				}),
				marks: contents.flatMap(({ manifest }) =>
					["user_1", "user_2"].flatMap((reviewerId) =>
						store.marks({ ...reviewer, reviewerId, comparisonId: manifest.comparison.id }),
					),
				),
				events,
				text,
			};
			return earlierWork({ ...reviewer, reviewId }, held);
		},
	};
}

const a = fileChange("a");
const unchanged = { fileId: "file_same", path: "src/same.ts", blob: blobId(13), ownerIds: [] };
const edited = fileChange("a", { patchDigest: digestOf("4") });
const described = (proposedText: string): BehaviorChange => ({
	id: "bc_1",
	entity: { kind: "file", id: a.fileId },
	sectionId: "runs",
	baseText: null,
	proposedText,
	origin: "authored",
	evidenceIds: [],
	verification: "unverified",
	anchors: [],
});

/** What a file that was marked on the first comparison is on the last one. */
async function reopenedAfter(...contents: Array<ReviewedContent>) {
	const review = reviewOf(...contents);
	await review.mark("cmp_1", a.fileId);
	return (await review.work()).reopened;
}
const entry = { path: "src/a.ts", fileId: a.fileId, on: on("cmp_1") };

test("earlier: C2 a file whose change is another one reopens for its patch", async () => {
	const [first, last] = [contentOf("cmp_1", [a]), contentOf("cmp_2", [edited])];
	expect(await reopenedAfter(first, last)).toEqual([{ ...entry, reason: "patch" }]);
});

test("earlier: C2 a file whose description is another one reopens for its context", async () => {
	const [first, last] = ["One.", "Two."].map((text, index) =>
		contentOf(`cmp_${index + 1}`, [a], { behaviorChanges: [described(text)] }),
	);
	if (first === undefined || last === undefined) {
		expect.fail("There are two comparisons.");
	}
	expect(await reopenedAfter(first, last)).toEqual([{ ...entry, reason: "context" }]);
});

test("earlier: C2 a file whose change isn't whole reopens as incomplete", async () => {
	const last = contentOf("cmp_2", [{ ...a, patch: "truncated" }]);
	expect(await reopenedAfter(contentOf("cmp_1", [a]), last)).toEqual([
		{ ...entry, reason: "incomplete" },
	]);
});

test("earlier: C2 a file that left the change isn't listed any more", async () => {
	const { fileId: _fileId, ...gone } = entry;
	expect(await reopenedAfter(contentOf("cmp_1", [a]), contentOf("cmp_2", []))).toEqual([
		{ ...gone, reason: "not-listed" },
	]);
});

test("earlier: C2 a file that changed and changed back says that it's the one reviewed", async () => {
	const contents = [contentOf("cmp_1", [a]), contentOf("cmp_2", [edited]), contentOf("cmp_3", [a])];
	expect(await reopenedAfter(...contents)).toEqual([{ ...entry, reason: "returned" }]);
});

test("earlier: C2 a file with another name says so, one that the pull request added too", async () => {
	const moved = fileChange("moved", { oldPath: "src/a.ts", newPath: "src/b.ts" });
	expect(await reopenedAfter(contentOf("cmp_1", [a]), contentOf("cmp_2", [moved]))).toEqual([
		{ ...entry, fileId: "file_moved", reason: "renamed" },
	]);
	const added = { oldPath: null, oldBlob: null, oldMode: null, status: "added" } as const;
	const first = contentOf("cmp_1", [{ ...a, ...added }]);
	const last = contentOf("cmp_2", [{ ...moved, ...added }]);
	expect(await reopenedAfter(first, last)).toEqual([
		{ ...entry, fileId: "file_moved", reason: "renamed" },
	]);
});

test("earlier: C2 a file whose name is withheld isn't listed, and the answer says there is one", async () => {
	const withheld = { ...a, oldPath: standIns.file(1), newPath: standIns.file(1) };
	const review = reviewOf(contentOf("cmp_1", [withheld]), contentOf("cmp_2", [withheld]));
	expect(await review.work()).toMatchObject({ reopened: [], hasWithheld: false });
	await review.mark("cmp_1", a.fileId);
	expect(await review.work()).toMatchObject({ reopened: [], hasWithheld: true });
	await review.unmark("cmp_1", a.fileId);
	expect((await review.work()).hasWithheld).toBe(false);
});

const renamed = (name: string) =>
	fileChange(name, { oldPath: "src/a.ts", newPath: `src/${name}.ts`, patchDigest: digestOf("5") });

test("earlier: C3 a file that was renamed twice leaves the list once it's marked", async () => {
	const review = reviewOf(
		contentOf("cmp_1", [a]),
		contentOf("cmp_2", [renamed("b")]),
		contentOf("cmp_3", [renamed("c")]),
	);
	await review.mark("cmp_1", "file_a");
	await review.mark("cmp_2", "file_b");
	// Both names lead to one file, which was reviewed last under the second.
	expect((await review.work()).reopened).toEqual([
		{ path: "src/b.ts", fileId: "file_c", reason: "renamed", on: on("cmp_2") },
	]);
	await review.mark("cmp_3", "file_c");
	expect((await review.work()).reopened).toEqual([]);
});

test("earlier: C3 a file stays off the list when its new mark is taken off again", async () => {
	const review = reviewOf(
		contentOf("cmp_1", [a]),
		contentOf("cmp_2", [a]),
		contentOf("cmp_3", [edited]),
	);
	const mark = await review.mark("cmp_1", a.fileId);
	await review.carry(mark, "cmp_2");
	// The carried mark is of the same review of the file, so it names the newer comparison.
	expect((await review.work()).reopened).toEqual([{ ...entry, reason: "patch", on: on("cmp_2") }]);
	await review.mark("cmp_3", a.fileId);
	await review.unmark("cmp_3", a.fileId);
	expect((await review.work()).reopened).toEqual([]);

	// One that was taken off where it had carried to is off, though the first one still stands.
	const other = reviewOf(
		contentOf("cmp_1", [a]),
		contentOf("cmp_2", [a]),
		contentOf("cmp_3", [edited]),
	);
	await other.carry(await other.mark("cmp_1", a.fileId), "cmp_2");
	await other.unmark("cmp_2", a.fileId);
	expect((await other.work()).reopened).toEqual([]);

	// So is one that was taken off where there was no mark to take off.
	const later = reviewOf(
		contentOf("cmp_1", [a]),
		contentOf("cmp_2", [a]),
		contentOf("cmp_3", [edited]),
	);
	await later.mark("cmp_1", a.fileId);
	later.act("cmp_2", { kind: "unmark-file", fileId: a.fileId });
	expect((await later.work()).reopened).toEqual([]);
	await later.mark("cmp_2", a.fileId);
	later.act("cmp_3", { kind: "unmark-file", fileId: a.fileId });
	expect((await later.work()).reopened).toEqual([]);
});

test("earlier: C3 a file whose mark was taken off isn't listed once it leaves the change", async () => {
	const review = reviewOf(contentOf("cmp_1", [a]), contentOf("cmp_2", [a]), contentOf("cmp_3", []));
	await review.carry(await review.mark("cmp_1", a.fileId), "cmp_2");
	await review.unmark("cmp_2", a.fileId);
	expect((await review.work()).reopened).toEqual([]);
	// Marked once more, it was reviewed after all.
	await review.mark("cmp_2", a.fileId);
	expect((await review.work()).reopened).toEqual([
		{ path: "src/a.ts", reason: "not-listed", on: on("cmp_2") },
	]);
});

test("earlier: C1 back on a commit where its mark was taken off, a file reviewed since is listed", async () => {
	// The review returned to the first commit, which makes that one the latest again.
	const review = reviewOf(contentOf("cmp_2", [edited]), contentOf("cmp_1", [a]));
	await review.mark("cmp_1", a.fileId);
	await review.unmark("cmp_1", a.fileId);
	await review.mark("cmp_2", a.fileId);
	expect((await review.work()).reopened).toEqual([{ ...entry, reason: "patch", on: on("cmp_2") }]);
});

test("earlier: a comparison that can't be read is named, unless each of its marks carried", async () => {
	const review = reviewOf(
		contentOf("cmp_1", [a]),
		contentOf("cmp_2", [a]),
		contentOf("cmp_3", [edited]),
	);
	const mark = await review.mark("cmp_1", a.fileId);
	review.lose("cmp_1");
	expect(await review.work()).toMatchObject({ reopened: [], unread: [on("cmp_1")] });
	await review.carry(mark, "cmp_2");
	expect(await review.work()).toMatchObject({ reopened: [{ reason: "patch" }], unread: [] });

	// One action marks a whole group, and here only one of its two files carried.
	const other = { ...mark, fileId: "file_b", patchDigest: digestOf("9") };
	await review.carry(other, "cmp_1");
	expect((await review.work()).unread).toEqual([on("cmp_1")]);
});

test("earlier: a comparison that can't be read is named only for a mark that still stands on it", async () => {
	const contents = [contentOf("cmp_1", [a]), contentOf("cmp_2", [a]), contentOf("cmp_3", [a])];
	const unmarked = reviewOf(...contents);
	unmarked.lose("cmp_2");
	await unmarked.mark("cmp_1", a.fileId);
	expect((await unmarked.work()).unread).toEqual([]);

	const review = reviewOf(...contents);
	review.lose("cmp_1");
	await review.mark("cmp_2", a.fileId);
	expect((await review.work()).unread).toEqual([]);
	// The same change was marked anew on the next one, which didn't carry this mark.
	await review.mark("cmp_1", a.fileId);
	expect((await review.work()).unread).toEqual([on("cmp_1")]);
	await review.unmark("cmp_1", a.fileId);
	expect((await review.work()).unread).toEqual([]);
});

test("earlier: the newest mark of a file counts, whichever comparison it's on", async () => {
	const files = [a, fileChange("b")];
	const review = reviewOf(
		contentOf("cmp_1", files),
		contentOf("cmp_2", files),
		contentOf("cmp_3", [edited, fileChange("0", { oldPath: "src/b.ts" })]),
	);
	await review.mark("cmp_2", "file_b");
	await review.mark("cmp_1", "file_b");
	await review.mark("cmp_1", "file_a");
	// By path, whatever the reasons.
	expect((await review.work()).reopened).toMatchObject([
		{ path: "src/a.ts", reason: "patch", on: on("cmp_1") },
		{ path: "src/b.ts", reason: "renamed", on: on("cmp_1") },
	]);
});

test("earlier: a mark that was undone with its group is off, until the file is marked again", async () => {
	const contents = ["cmp_1", "cmp_2", "cmp_3"].map((id) => contentOf(id, [a]));
	const review = reviewOf(...contents, contentOf("cmp_4", [edited]));
	const undo = { kind: "undo-group", batchId: "op_1" } as const;
	await review.carry(await review.mark("cmp_1", a.fileId), "cmp_2");
	await review.unmark("cmp_2", a.fileId, undo);
	expect((await review.work()).reopened).toEqual([]);
	await review.mark("cmp_3", a.fileId);
	expect((await review.work()).reopened).toMatchObject([{ on: on("cmp_3") }]);
	// Undone where an older comparison is, which was open again by then.
	await review.unmark("cmp_1", a.fileId, undo);
	expect((await review.work()).reopened).toEqual([]);
});

/** Two comparisons of one file, by its text on each head. */
function texted(before: string, after: string) {
	const [was, now] = [blobId(11), blobId(12)];
	const review = reviewOf(
		contentOf("cmp_1", [{ ...a, newBlob: was }]),
		contentOf("cmp_2", [{ ...edited, newBlob: now }]),
	);
	Object.assign(review.texts, { [was]: before, [now]: after });
	return { ...review, now };
}

test("earlier: C4 a comment goes along with its lines, and is outdated without them", async () => {
	const text = "one\ntwo\nthree\nfour\nfive\nsix\nseven\n";
	const moved = texted(text, `new\nnew\n${text}`);
	const anchor = await moved.comment("cmp_1", a.fileId, 4);
	const [comment] = (await moved.work()).comments;
	expect(comment).toMatchObject({
		on: on("cmp_1"),
		path: "src/a.ts",
		fileId: a.fileId,
		code: { firstLine: 4, lines: ["four\n"] },
		now: { comparisonId: "cmp_2", blob: moved.now, state: "current" },
	});
	expect(comment?.now?.target).toMatchObject({ startLine: 6, endLine: 6 });
	expect(comment?.comment.anchor).toEqual(anchor);

	const gone = texted(text, text.replace("four\n", ""));
	await gone.comment("cmp_1", a.fileId, 4);
	const [outdated] = (await gone.work()).comments;
	expect(outdated?.now).toBeUndefined();
	expect(outdated?.code).toEqual({ firstLine: 4, lines: ["four\n"] });
});

test("earlier: C4 a comment never goes to the copy of a line that stood twice", async () => {
	const block = "a\nb\nc\nd\nsame\ne\nf\ng\nh\n";
	const review = texted(`${block}between\n${block}`, `between\n${block}`);
	await review.comment("cmp_1", a.fileId, 5);
	const [comment] = (await review.work()).comments;
	expect(comment?.now).toBeUndefined();
	expect(comment?.code?.lines).toEqual(["same\n"]);
});

test("earlier: a comment on a whole file needs no text, and one text is asked for once", async () => {
	const review = texted("one\ntwo\n", "one\n2\n");
	await review.comment("cmp_1", a.fileId);
	expect((await review.work()).comments).toMatchObject([
		{ now: { comparisonId: "cmp_2", blob: review.now, target: { kind: "file" } } },
	]);
	expect(review.asked).toEqual([]);
	await review.comment("cmp_1", a.fileId, 1);
	await review.comment("cmp_1", a.fileId, 2);
	await review.work();
	expect(review.asked).toEqual([blobId(11), blobId(12)]);
});

test("earlier: a comment whose text or comparison can't be read keeps its words", async () => {
	const review = texted("one\n", "one\n");
	await review.comment("cmp_1", a.fileId, 1);
	delete review.texts[blobId(11)];
	const [noText] = (await review.work()).comments;
	expect(noText).toMatchObject({ comment: { body: "Why?" }, path: "src/a.ts" });
	expect(noText?.now ?? noText?.code).toBeUndefined();
	review.lose("cmp_1");
	expect((await review.work()).comments).toMatchObject([
		{ comment: { body: "Why?" }, on: on("cmp_1") },
	]);
});

test("earlier: one viewer never gets another's work", async () => {
	const review = texted("one\n", "one\n");
	await review.comment("cmp_1", a.fileId, 1, "user_2");
	review.act("cmp_1", { kind: "decide", decision: "approve", body: "" }, "user_2");
	await review.mark("cmp_1", a.fileId, "user_2");
	const work = await review.work();
	expect(work.reopened).toEqual([]);
	expect(work.comments).toEqual([]);
	expect(work.decision).toBeUndefined();
});

test("earlier: one review never gets another's work", async () => {
	const review = texted("one\n", "one\n");
	await review.comment("cmp_1", a.fileId, 1);
	await review.mark("cmp_1", a.fileId);
	expect(await review.work({ reviewId: "rev_2" })).toMatchObject({ reopened: [], comments: [] });
});

test("earlier: a commit that the log doesn't name comes from the comparison itself", async () => {
	const review = reviewOf(contentOf("cmp_1", [a]), contentOf("cmp_2", [edited]));
	await review.mark("cmp_1", a.fileId);
	expect((await review.work({ hasHeads: false })).reopened).toEqual([
		{ ...entry, reason: "patch" },
	]);
});

test("earlier: each comment is there once, with the path of a file that didn't change too", async () => {
	const first = contentOf("cmp_1", [a]);
	first.manifest.unchangedFiles.push(unchanged);
	const review = reviewOf(first, contentOf("cmp_2", [a]), contentOf("cmp_3", [a]));
	review.texts[unchanged.blob] = "one\n";
	await review.comment("cmp_1", unchanged.fileId, 1);
	await review.comment("cmp_2", a.fileId);
	expect((await review.work()).comments).toMatchObject([
		{ on: on("cmp_1"), path: "src/same.ts", code: { lines: ["one\n"] } },
		{ on: on("cmp_2"), path: "src/a.ts" },
	]);
});

test("earlier: comments on two files with one text each stay on their own", async () => {
	const files = ["a", "b"].map((name) => fileChange(name, { newBlob: blobId(11) }));
	const review = reviewOf(contentOf("cmp_1", files), contentOf("cmp_2", files));
	review.texts[blobId(11)] = "one\n";
	await review.comment("cmp_1", "file_a", 1);
	await review.comment("cmp_1", "file_b", 1);
	review.asked.length = 0;
	const { comments } = await review.work();
	expect(comments.map(({ now }) => now?.fileId)).toEqual(["file_a", "file_b"]);
	// The same text is on both comparisons, so the latest one isn't asked for it.
	expect(review.asked).toEqual([blobId(11), blobId(11)]);
});

test("earlier: a comment on a deleted file is on it, and one with no latest text is outdated", async () => {
	const deleted = { ...a, newPath: null, newBlob: null, newMode: null, status: "removed" } as const;
	const onFile = reviewOf(contentOf("cmp_1", [deleted]), contentOf("cmp_2", [deleted]));
	await onFile.comment("cmp_1", a.fileId);
	expect((await onFile.work()).comments).toMatchObject([{ now: { comparisonId: "cmp_2" } }]);

	const review = texted("one\n", "one\n");
	await review.comment("cmp_1", a.fileId, 1);
	delete review.texts[review.now];
	const [comment] = (await review.work()).comments;
	expect(comment?.now).toBeUndefined();
	expect(comment?.code?.lines).toEqual(["one\n"]);
});

const findingOn = (id: string, anchors: Array<Anchor> = []): Evidence => ({
	id,
	kind: "check",
	revision: "1".repeat(40),
	source: "independent-check",
	recordedAt: "2026-01-02T09:00:00.000Z",
	summary: "The tests fail.",
	anchors,
});
const checkOf = (result: CheckRun["result"], evidenceIds: Array<string>): CheckRun => ({
	id: `check_${result}`,
	name: "unit",
	revision: "1".repeat(40),
	result,
	output: "",
	completedAt: null,
	evidenceIds,
});
const resolve: ReviewAction = { kind: "resolve-finding", evidenceId: "ev_1" };
const before = contentOf("cmp_1", [a], {
	evidence: [findingOn("ev_1")],
	checks: [checkOf("failed", ["ev_1"])],
});

/** What the answer says of a finding that was resolved on `cmp_1`. */
async function resolvedBefore(latest: Partial<ReviewedContent>) {
	const review = reviewOf(before, contentOf("cmp_2", [a], latest));
	review.act("cmp_1", resolve);
	return review.work();
}

test("earlier: C7 a changed check reopens a resolved finding that the latest still has", async () => {
	const evidence = [findingOn("ev_1")];
	const checks = [checkOf("warning", ["ev_1"])];
	expect(await resolvedBefore({ evidence, checks })).toMatchObject({
		findings: [],
		resolved: [{ evidenceId: "ev_1", on: on("cmp_1") }],
		rechecked: [
			{ evidenceId: "ev_1", check: "unit", before: ["failed"], now: ["warning"], on: on("cmp_1") },
		],
	});
	// The same result, or checks that nobody could read, say nothing.
	for (const same of [[checkOf("failed", ["ev_1"])], null]) {
		expect((await resolvedBefore({ evidence, checks: same })).rechecked).toEqual([]);
	}
});

test("earlier: C7 a changed check reopens a resolved finding that went away with it", async () => {
	expect(await resolvedBefore({ checks: [] })).toMatchObject({
		findings: [{ evidence: { id: "ev_1" }, on: on("cmp_1"), isResolved: true }],
		resolved: [],
		rechecked: [{ evidenceId: "ev_1", before: ["failed"], now: [] }],
	});
});

test("earlier: C7 a changed check reopens a resolved finding that its new run doesn't cite", async () => {
	expect(await resolvedBefore({ checks: [checkOf("passed", [])] })).toMatchObject({
		findings: [{ evidence: { id: "ev_1" } }],
		rechecked: [{ evidenceId: "ev_1", before: ["failed"], now: ["passed"] }],
	});
});

test("earlier: C16 what was done on the latest comparison wins over an earlier resolve", async () => {
	const last = contentOf("cmp_2", [a], { evidence: [findingOn("ev_1")] });
	const review = reviewOf(before, last);
	review.act("cmp_1", resolve);
	review.act("cmp_1", { kind: "reopen-finding", evidenceId: "ev_1" });
	expect((await review.work()).resolved).toEqual([]);
	review.act("cmp_1", resolve);
	expect((await review.work()).resolved).toHaveLength(1);
	review.act("cmp_2", resolve);
	expect((await review.work()).resolved).toEqual([]);
});

test("earlier: C6 a finding that the latest lacks comes from the newest comparison with it", async () => {
	const anchor: Anchor = {
		comparisonId: "cmp_2",
		fileId: a.fileId,
		blob: blobId(2),
		state: "current",
		target: { kind: "file" },
	};
	const second = contentOf("cmp_2", [a, fileChange("b")], {
		evidence: [findingOn("ev_1", [anchor])],
	});
	second.manifest.unchangedFiles.push(unchanged);
	const { findings } = await reviewOf(before, second, contentOf("cmp_3", [a])).work();
	expect(findings).toEqual([
		{
			evidence: findingOn("ev_1", [anchor]),
			on: on("cmp_2"),
			isResolved: false,
			files: { files: [a], unchangedFiles: [] },
		},
	]);
});

test("earlier: C8 the last decision counts until there's one on the latest comparison", async () => {
	const review = reviewOf(before, contentOf("cmp_2", [a]), contentOf("cmp_3", [a]));
	expect((await review.work()).decision).toBeUndefined();
	review.act("cmp_1", { kind: "decide", decision: "comment", body: "" });
	review.act("cmp_2", { kind: "decide", decision: "approve", body: "Good." });
	expect((await review.work()).decision).toMatchObject({
		kind: "approve",
		body: "Good.",
		on: on("cmp_2"),
	});
	// The review can have moved on to one that the host doesn't have yet.
	review.act("cmp_9", { kind: "decide", decision: "comment", body: "" });
	expect((await review.work()).decision?.on).toEqual(on("cmp_2"));
	review.act("cmp_3", { kind: "decide", decision: "comment", body: "" });
	expect((await review.work()).decision).toBeUndefined();
});

test("earlier: C8 back on a commit that has a decision, a later one elsewhere isn't asked for again", async () => {
	const review = reviewOf(contentOf("cmp_2", [a]), contentOf("cmp_1", [a]));
	review.act("cmp_1", { kind: "decide", decision: "approve", body: "" });
	review.act("cmp_2", { kind: "decide", decision: "comment", body: "" });
	expect((await review.work()).decision).toBeUndefined();
});
