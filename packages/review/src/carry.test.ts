import type {
	BehaviorChange,
	FileChange,
	Pattern,
	ReviewAction,
	ReviewEvent,
	ReviewMark,
} from "@mergemap/contracts";
import { expect, test } from "vitest";

import { behaviorAround } from "./behavior";
import { carryMarks } from "./carry";
import type { CarriedContent, ReopenReason } from "./carry";
import { behaviorDigest, ruleDigest } from "./digest";
import { applyBatch, isActive, markFile, undoBatch, unmarkFile } from "./marks";
import { memoryMarkStore } from "./memory";
import { replayMarks } from "./replay";
import { standIns } from "./stand-ins";
import { comparison, digestOf, fileChange } from "./test-support";

const reviewer = { reviewId: "rev_1", reviewerId: "user_1" };
const ruleVersions = { rule_1: "1" };
const RULE = { ruleId: "rule_1", ruleVersion: "1" };

const textOn = (fileId: string, proposedText: string, kind: "file" | "subsystem" = "file") =>
	({
		id: `bc_${fileId}`,
		entity: { kind, id: fileId },
		sectionId: "runs",
		baseText: null,
		proposedText,
		origin: "authored",
		evidenceIds: [],
		verification: "unverified",
		anchors: [],
	}) satisfies BehaviorChange;

/** A file has one ID on every comparison here, as on a reviewer's machine. */
const latestFileId = ({ fileId }: { fileId: string }): string => fileId;

/** One comparison of the review, with a group of all its files when it's given a digit for one. */
function contentOf(
	id: string,
	files: Array<FileChange>,
	{ behavior = [], group }: { behavior?: Array<BehaviorChange>; group?: string } = {},
): CarriedContent {
	const pattern = (digit: string): Pattern => ({
		...RULE,
		id: `${id}/rule_1`,
		comparisonId: id,
		manifestDigest: digestOf(digit),
		candidates: files.map(({ fileId }) => fileId),
		matches: files.map(({ fileId }) => ({ fileId, occurrences: 1 })),
		exceptions: [],
	});
	return {
		manifest: { comparison: { ...comparison, id }, files, subsystems: [] },
		behaviorChanges: behavior,
		patterns: group === undefined ? [] : [pattern(group)],
	};
}

/** A review that moves between comparisons, with each thing done and each move as the hosts do them. */
function reviewAt(first: CarriedContent) {
	let current = first;
	let store = memoryMarkStore();
	const events: Array<ReviewEvent> = [];
	const comparisonIds = new Set<string>();
	const marksOn = (comparisonId: string) => store.marks({ ...reviewer, comparisonId });
	const all = () => [...comparisonIds].flatMap(marksOn);
	const record = (action: ReviewAction) => {
		const operationId = `op_${events.length + 1}`;
		const comparisonId = current.manifest.comparison.id;
		comparisonIds.add(comparisonId);
		const at = "2026-01-05T10:00:00Z";
		const actorId = reviewer.reviewerId;
		events.push({
			sequence: events.length + 1,
			operationId,
			snapshotId: `snap_${comparisonId}`,
			action,
			actorId,
			reviewId: reviewer.reviewId,
			comparisonId,
			at,
		});
		return { ...reviewer, actorId, operationId, at };
	};
	const idOf = () => current.manifest.comparison.id;
	return {
		events,
		all,
		marks: () => marksOn(idOf()),
		isMarked: (name = "a") =>
			marksOn(idOf()).some((mark) => mark.fileId === `file_${name}` && isActive(mark)),
		async mark(name = "a") {
			const file = current.manifest.files.find(({ fileId }) => fileId === `file_${name}`);
			if (file === undefined) {
				throw new Error(`The comparison has no file_${name}.`);
			}
			const contextDigest = await behaviorDigest(behaviorAround(current, file));
			const by = record({ kind: "mark-file", fileId: file.fileId, contextDigest });
			await markFile({ ...by, contextDigest }, file, idOf(), store);
		},
		async unmark(name = "a") {
			const fileId = `file_${name}`;
			const by = record({ kind: "unmark-file", fileId });
			await unmarkFile({ ...by, comparisonId: idOf(), fileId }, store);
		},
		/** Marks the group, and gives its batch. */
		async markGroup(): Promise<string> {
			const [pattern] = current.patterns;
			if (pattern === undefined) {
				throw new Error("The comparison has no group.");
			}
			const { id: patternId, manifestDigest } = pattern;
			const by = record({ kind: "mark-group", patternId, manifestDigest });
			const { files } = current.manifest;
			const batch = { ...by, batchId: by.operationId, manifestDigest };
			expect(await applyBatch(batch, { pattern, files }, store)).toMatchObject({ ok: true });
			return by.operationId;
		},
		async undo(batchId: string) {
			const by = record({ kind: "undo-group", batchId });
			await undoBatch({ ...by, comparisonId: idOf(), batchId }, store);
		},
		async move(next: CarriedContent, { isReadable = true, versions = ruleVersions } = {}) {
			const carried = await carryMarks(
				reviewer,
				isReadable ? current : undefined,
				next,
				{ marks: all(), events, latestFileId },
				versions,
			);
			const written = new Set(carried.marks.map(({ fileId }) => fileId));
			const nextId = next.manifest.comparison.id;
			const kept = all().filter(
				(mark) => mark.comparisonId !== nextId || !written.has(mark.fileId),
			);
			comparisonIds.add(nextId);
			store = memoryMarkStore([...kept, ...carried.marks]);
			current = next;
			return carried;
		},
		/** The marks of the open comparison, as a sync makes them again. */
		replayed: () =>
			replayMarks({ ...reviewer, comparisonId: idOf() }, events, marksOn(idOf()), {
				files: current.manifest.files,
				patterns: current.patterns,
			}),
	};
}

const [a, b] = [fileChange("a"), fileChange("b")];
const edited = fileChange("a", { patchDigest: digestOf("4") });
const before = contentOf("cmp_1", [a, b], { group: "7" });
const after = contentOf("cmp_2", [a, b], { group: "8" });

test("a mark by hand and a group's both carry, as the reviewer's own, and carry again", async () => {
	for (const act of ["mark", "markGroup"] as const) {
		const review = reviewAt(before);
		await review[act]();
		const [made] = review.marks();
		const carried = await review.move(after);

		expect(review.isMarked()).toBe(true);
		expect(carried.reopened).toEqual([]);
		const { batchId: _batchId, ...entry } = made?.history[0] ?? expect.fail("No mark was made.");
		const contextDigest = await (act === "mark" ? behaviorDigest([]) : ruleDigest("rule_1", "1"));
		expect(review.marks()[0]).toEqual({
			...reviewer,
			comparisonId: "cmp_2",
			fileId: "file_a",
			patchDigest: a.patchDigest,
			contextDigest,
			operationId: "op_1",
			history: [entry],
		});
		// The group is gone by now, and its rule still says what was seen.
		await review.move(contentOf("cmp_3", [a]));
		expect(review.isMarked()).toBe(true);
		expect(review.marks()[0]?.contextDigest).toBe(contextDigest);
		expect(review.events).toHaveLength(1);
	}
});

test("carry: C2 another reviewer's mark doesn't carry", async () => {
	const review = reviewAt(before);
	await review.mark();
	const marks = review.all();
	const about = { marks, events: review.events, latestFileId: () => "file_a" };
	const carryFor = (who: typeof reviewer) => carryMarks(who, before, after, about, ruleVersions);

	expect((await carryFor(reviewer)).marks).toHaveLength(1);
	expect(await carryFor({ ...reviewer, reviewerId: "user_2" })).toEqual({
		marks: [],
		reopened: [],
	});
	expect((await carryFor({ ...reviewer, reviewId: "rev_2" })).marks).toEqual([]);
});

/** What a move does to a mark on `file_a`, made by hand or with its group. */
async function moved(
	from: CarriedContent,
	to: CarriedContent,
	{ act = "mark", versions = ruleVersions }: { act?: "mark" | "markGroup"; versions?: object } = {},
) {
	const review = reviewAt(from);
	await review[act]();
	const { reopened } = await review.move(to, { versions: { ...ruleVersions, ...versions } });
	return { isMarked: review.isMarked(), reopened };
}
const reopens = (reason: ReopenReason, latestFileId?: string) => ({
	isMarked: false,
	reopened: [{ fileId: "file_a", reason, ...(latestFileId !== undefined && { latestFileId }) }],
});

test("carry: C2 a mark doesn't carry to another file with the same patch digest", async () => {
	const other = contentOf("cmp_2", [fileChange("b", { patchDigest: a.patchDigest })]);
	expect(await moved(before, other)).toEqual(reopens("not-listed"));
});

test("carry: C2 a mark doesn't carry to another patch", async () => {
	expect(await moved(before, contentOf("cmp_2", [edited]))).toEqual(reopens("patch", "file_a"));
});

test("carry: C2 a mark by hand doesn't carry to another behavior, of the file or of its owner", async () => {
	for (const [id, kind] of [
		["file_a", "file"],
		["sub_core", "subsystem"],
	] as const) {
		const [was, now] = ["Once.", "Twice."].map((text) => textOn(id, text, kind));
		const from = contentOf("cmp_1", [a], { behavior: [was ?? expect.fail()] });
		const same = contentOf("cmp_2", [a], { behavior: [was ?? expect.fail()] });
		const changed = contentOf("cmp_2", [a], { behavior: [now ?? expect.fail()] });
		expect(await moved(from, same)).toEqual({ isMarked: true, reopened: [] });
		expect(await moved(from, changed)).toEqual(reopens("context", "file_a"));
		expect(await moved(from, contentOf("cmp_2", [a]))).toEqual(reopens("context", "file_a"));
	}
});

test("carry: C2 a group's mark doesn't carry to another version of its rule", async () => {
	const act = "markGroup";
	expect(await moved(before, after, { act })).toEqual({ isMarked: true, reopened: [] });
	const { isMarked, reopened } = await moved(before, after, { act, versions: { rule_1: "2" } });
	expect(isMarked).toBe(false);
	expect(reopened).toEqual(
		["file_a", "file_b"].map((fileId) => ({ fileId, latestFileId: fileId, reason: "context" })),
	);

	// Nor does one that was carried already.
	const review = reviewAt(before);
	await review.markGroup();
	await review.move(after);
	const next = contentOf("cmp_3", [a, b]);
	expect((await review.move(next, { versions: { rule_1: "2" } })).marks).toEqual([]);
});

test("carry: C4 a changed patch is the reason, also for a file that was renamed", async () => {
	expect(await moved(before, contentOf("cmp_2", [edited]))).toEqual(reopens("patch", "file_a"));
	const renamed = fileChange("new", { oldPath: "src/a.ts", status: "renamed" });
	expect(await moved(before, contentOf("cmp_2", [renamed]))).toEqual(reopens("patch", "file_new"));
});

test("carry: C4 a changed context is the reason, also for a digest that isn't of what was there", async () => {
	const behavior = [textOn("file_a", "Twice.")];
	const changed = contentOf("cmp_2", [a], { behavior });
	expect(await moved(before, changed)).toEqual(reopens("context", "file_a"));

	const review = reviewAt(before);
	await review.mark();
	const marks = review.all().map((mark) => ({ ...mark, contextDigest: digestOf("9") }));
	const about = { marks, events: review.events, latestFileId: () => "file_a" };
	expect(await carryMarks(reviewer, before, after, about, ruleVersions)).toEqual({
		marks: [],
		reopened: reopens("context", "file_a").reopened,
	});
});

test("carry: C4 a patch that isn't all there is the reason", async () => {
	const part = fileChange("a", { patch: "truncated" });
	expect(await moved(before, contentOf("cmp_2", [part]))).toEqual(reopens("incomplete", "file_a"));
});

test("carry: C4 a file that the change no longer has is the reason, and so is a withheld name", async () => {
	expect(await moved(before, contentOf("cmp_2", [b]))).toEqual(reopens("not-listed"));
	const path = standIns.file(1);
	const withheld = fileChange("a", { oldPath: path, newPath: path });
	const [from, to] = ["cmp_1", "cmp_2"].map((id) => contentOf(id, [withheld]));
	expect(await moved(from ?? before, to ?? after)).toEqual(reopens("not-listed"));
});

test("carry: C5 a file that was unmarked stays unmarked", async () => {
	const review = reviewAt(before);
	await review.mark();
	await review.mark("b");
	await review.unmark();
	expect(await review.move(after)).toMatchObject({ marks: [{ fileId: "file_b" }], reopened: [] });
	expect([review.isMarked(), review.isMarked("b")]).toEqual([false, true]);
});

test("carry: C5 a file whose group was undone stays unmarked", async () => {
	const review = reviewAt(before);
	await review.undo(await review.markGroup());
	expect(await review.move(after)).toEqual({ marks: [], reopened: [] });
	expect(review.isMarked()).toBe(false);
});

test("carry: C5 a file unmarked since isn't marked again when the review returns to a commit", async () => {
	const review = reviewAt(before);
	await review.mark();
	await review.move(after);
	await review.unmark();
	await review.move(contentOf("cmp_3", [a, b]));
	const { marks, reopened } = await review.move(before);

	expect(review.isMarked()).toBe(false);
	expect(reopened).toEqual([]);
	expect(marks[0]?.history.map(({ kind, operationId }) => [kind, operationId])).toEqual([
		["marked", "op_1"],
		["unmarked", "op_2"],
	]);
});

test("carry: C5 an older unmark takes off no newer mark when the review returns to a commit", async () => {
	const changed = contentOf("cmp_2", [edited, b]);
	const review = reviewAt(before);
	await review.mark();
	await review.unmark();
	await review.move(changed);
	await review.mark();
	await review.move(before);
	expect(review.isMarked()).toBe(false);
	expect((await review.move(changed)).marks).toEqual([]);
	expect(review.isMarked()).toBe(true);
});

test("carry: C5 a return takes the older mark off also when the previous snapshot can't be read", async () => {
	const review = reviewAt(before);
	await review.mark();
	await review.mark("b");
	await review.move(after);
	await review.unmark();
	const { marks } = await review.move(before, { isReadable: false });
	expect(marks).toHaveLength(1);
	expect([review.isMarked(), review.isMarked("b")]).toEqual([false, true]);
	// Nothing carries from what can't be read.
	expect(await review.move(contentOf("cmp_3", [a, b]), { isReadable: false })).toEqual({
		marks: [],
		reopened: [],
	});
});

const byFile = (marks: Array<ReviewMark>) =>
	[...marks].sort((x, y) => (x.fileId < y.fileId ? -1 : 1));

/** Everything a reviewer and an author can do in the model below, by name. */
type Step = "mark" | "unmark" | "mark group" | "undo group" | "cmp_1" | "cmp_2" | "cmp_3";
const steps: Array<Step> = [
	"mark",
	"unmark",
	"mark group",
	"undo group",
	"cmp_1",
	"cmp_2",
	"cmp_3",
];
const STEPS = 6;

/** Every list of steps that can be done: an undo follows a group, and a move goes elsewhere. */
function* sequences(
	done: Array<Step> = [],
	at: Step = "cmp_1",
	groupAt?: Step,
): Generator<Array<Step>> {
	if (done.length === STEPS) {
		yield done;
		return;
	}
	for (const step of steps) {
		if (step === at || (step === "undo group" && groupAt !== at)) {
			continue;
		}
		const isMove = step.startsWith("cmp_");
		const nextGroup = step === "mark group" ? at : step === "undo group" ? undefined : groupAt;
		yield* sequences([...done, step], isMove ? step : at, nextGroup);
	}
}

test(
	"carry: C5 no sequence of steps marks a file that was unmarked last, or loses a mark",
	{ timeout: 120_000 },
	async () => {
		const contents = new Map<Step, CarriedContent>([
			["cmp_1", before],
			["cmp_2", after],
			["cmp_3", contentOf("cmp_3", [a, b], { group: "9" })],
		]);
		let tried = 0;
		for (const sequence of sequences()) {
			const review = reviewAt(before);
			let at: Step = "cmp_1";
			let batch = "";
			/** Where the file has a mark that no unmark came after, and the batch that made it there. */
			const markedOn = new Map<Step, string | undefined>();
			for (const step of sequence) {
				if (step === "mark") {
					await review.mark();
					markedOn.set(at, undefined);
				} else if (step === "unmark") {
					await review.unmark();
					markedOn.clear();
				} else if (step === "mark group") {
					batch = await review.markGroup();
					// A file that is marked already stays as it was marked.
					markedOn.set(at, markedOn.has(at) ? markedOn.get(at) : batch);
				} else if (step === "undo group") {
					await review.undo(batch);
					if (markedOn.get(at) === batch) {
						markedOn.clear();
					}
				} else {
					await review.move(contents.get(step) ?? before);
					at = step;
					if (markedOn.size > 0) {
						markedOn.set(at, markedOn.get(at));
					}
				}
				// Compared first, since a matcher for each of the steps takes most of the time.
				const isMarked = markedOn.has(at);
				if (review.isMarked() !== isMarked) {
					expect.fail(`${sequence.join(", ")}: after ${step}, marked is ${!isMarked}`);
				}
			}
			const [made, held] = [await review.replayed(), review.marks()].map(byFile);
			expect(made, sequence.join(", ")).toEqual(held);
			tried += 1;
		}
		expect(tried).toBeGreaterThan(10_000);
	},
);

test("carry: C6 a mark doesn't carry from a patch that isn't complete", async () => {
	for (const patch of ["truncated", "binary", "inaccessible"] as const) {
		const from = contentOf("cmp_1", [fileChange("a", { patch })]);
		expect(await moved(from, after)).toEqual(reopens("incomplete", "file_a"));
	}
});

test("carry: C6 a mark doesn't carry to a patch that isn't complete", async () => {
	for (const patch of ["truncated", "binary", "inaccessible"] as const) {
		const to = contentOf("cmp_2", [fileChange("a", { patch })]);
		expect(await moved(before, to)).toEqual(reopens("incomplete", "file_a"));
	}
});

test("a file with another ID on each comparison is matched by its path, with its own text", async () => {
	const other = { ...a, fileId: "file_9" };
	const was = contentOf("cmp_1", [a], { behavior: [textOn("file_a", "Once.")] });
	const now = contentOf("cmp_2", [other], { behavior: [textOn("file_9", "Once.")] });
	const review = reviewAt(was);
	await review.mark();
	const about = { marks: review.all(), events: review.events, latestFileId: () => "file_9" };
	const { marks } = await carryMarks(reviewer, was, now, about, ruleVersions);
	expect(marks).toMatchObject([
		{ fileId: "file_9", contextDigest: await behaviorDigest(now.behaviorChanges) },
	]);
});

test("a mark that the latest comparison has already is neither written nor reopened", async () => {
	const changed = contentOf("cmp_2", [edited, b]);
	const review = reviewAt(before);
	await review.mark();
	const first = await review.move(changed);
	await review.mark();
	await review.move(before);
	expect(first.reopened).toHaveLength(1);
	expect(await review.move(changed)).toEqual({ marks: [], reopened: [] });
	const held: Array<ReviewMark> = review.marks();
	expect(held).toHaveLength(1);
});

test("an unmark that another comparison got while the review was past it counts too", async () => {
	const review = reviewAt(before);
	await review.mark();
	await review.move(after);
	expect(review.isMarked()).toBe(true);
	// It came back from the service, for the run that still has the first comparison open.
	const late: ReviewEvent = {
		...(review.events[0] ?? expect.fail("Nothing was marked.")),
		sequence: 2,
		operationId: "op_late",
		action: { kind: "unmark-file", fileId: "file_a" },
	};
	const about = {
		marks: review.all(),
		events: [...review.events, late],
		latestFileId,
	};
	const third = contentOf("cmp_3", [a, b]);
	expect(await carryMarks(reviewer, after, third, about, ruleVersions)).toEqual({
		marks: [],
		reopened: [],
	});
});

test("an unmark that found no mark still takes off an older one on the commit the review returns to", async () => {
	const review = reviewAt(before);
	await review.mark();
	await review.move(contentOf("cmp_2", [edited, b]));
	await review.unmark();
	await review.move(before);
	expect(review.isMarked()).toBe(false);
	expect(await review.replayed()).toEqual(review.marks());
});

test("carry: C2 another reviewer's unmark of the same file takes off no mark", async () => {
	const review = reviewAt(before);
	await review.mark();
	const theirs: ReviewEvent = {
		...(review.events[0] ?? expect.fail("Nothing was marked.")),
		sequence: 2,
		operationId: "op_theirs",
		actorId: "user_2",
		action: { kind: "unmark-file", fileId: "file_a" },
	};
	const about = { marks: review.all(), events: [...review.events, theirs], latestFileId };
	expect((await carryMarks(reviewer, before, after, about, ruleVersions)).marks).toHaveLength(1);
});

test("carry: C5 an unmark and a mark that no event tells of leave the file open", async () => {
	const review = reviewAt(before);
	await review.mark();
	await review.move(after);
	await review.unmark();
	const about = { marks: review.all(), events: [], latestFileId };
	const { marks } = await carryMarks(reviewer, after, before, about, ruleVersions);
	expect(marks.map(isActive)).toEqual([false]);
});

test("carry: C2 a mark made on another patch than the previous comparison lists doesn't carry", async () => {
	const review = reviewAt(before);
	await review.mark();
	const marks = review.all().map((mark) => ({ ...mark, patchDigest: digestOf("7") }));
	const about = { marks, events: review.events, latestFileId };
	expect(await carryMarks(reviewer, before, after, about, ruleVersions)).toEqual({
		marks: [],
		reopened: [{ fileId: "file_a", latestFileId: "file_a", reason: "patch" }],
	});
});

test("carry: C2 an unmark of the same file in another review takes off no mark", async () => {
	const review = reviewAt(before);
	await review.mark();
	const elsewhere: ReviewEvent = {
		...(review.events[0] ?? expect.fail("Nothing was marked.")),
		sequence: 2,
		operationId: "op_elsewhere",
		reviewId: "rev_2",
		action: { kind: "unmark-file", fileId: "file_a" },
	};
	const about = { marks: review.all(), events: [...review.events, elsewhere], latestFileId };
	expect((await carryMarks(reviewer, before, after, about, ruleVersions)).marks).toHaveLength(1);
});

test("carry: C5 a mark that no event tells of comes before an unmark that one does", async () => {
	const review = reviewAt(before);
	await review.mark();
	await review.move(after);
	await review.unmark();
	const about = { marks: review.all(), events: review.events.slice(1), latestFileId };
	const { marks } = await carryMarks(reviewer, after, before, about, ruleVersions);
	expect(marks.map(isActive)).toEqual([false]);
});

test("carry: C5 the last unmark is the last one done, in whatever order the marks come", async () => {
	const review = reviewAt(before);
	await review.mark();
	await review.unmark();
	await review.move(after);
	await review.mark();
	const third = contentOf("cmp_3", [a, b]);
	await review.move(third);
	await review.unmark();
	for (const marks of [review.all(), review.all().reverse()]) {
		const about = { marks, events: review.events, latestFileId };
		const carried = await carryMarks(reviewer, third, after, about, ruleVersions);
		expect(carried.marks.map(isActive)).toEqual([false]);
	}
});

test("only the previous comparison's marks carry or reopen, and only those that are still on", async () => {
	const review = reviewAt(before);
	await review.mark();
	await review.move(contentOf("cmp_2", [edited, b]));
	expect(await review.move(contentOf("cmp_3", [a, b]))).toEqual({ marks: [], reopened: [] });

	await review.mark("b");
	await review.unmark("b");
	expect(await review.move(contentOf("cmp_4", [a]))).toEqual({ marks: [], reopened: [] });
});
