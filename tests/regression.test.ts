import { expect, test } from "vitest";

import type { Anchor, FileChange } from "../packages/contracts/src/index";
import { aggregateEdges, changedEdges, resolveOwnership } from "../packages/graph/src/index";
import type { AggregateEdge, Ownership } from "../packages/graph/src/index";
import { openFixture } from "../packages/replay/src/index";
import type { FixtureName, FixtureProvider } from "../packages/replay/src/index";
import { CONTEXT_LINES } from "../packages/review/src/digest";
import {
	applyBatch,
	contextDigest,
	exceptionReasons,
	isActive,
	memoryMarkStore,
	resolveAnchor,
	resolveAnchors,
	splitLines,
	traceOrder,
	undoBatch,
} from "../packages/review/src/index";
import type { Trace } from "../packages/review/src/index";
import { filesOf, marksOf, ownershipOf, patternsOf, requestOf, resolvedIn } from "./replay";

// The behavior the interface prototype settled, held against the contract and the fixtures. A
// number is the test's place in the prototype's list, and the ones not here wait for their code.

/** The value, or an error that says what the fixture lacks. */
function given<T>(value: T | undefined | null, what: string): T {
	if (value === undefined || value === null) {
		throw new Error(`The fixture has no ${what}.`);
	}
	return value;
}

const fileOf = (files: Array<FileChange>, fileId: string): FileChange =>
	given(
		files.find((file) => file.fileId === fileId),
		fileId,
	);

/** The lines of a changed file's text at the head. */
async function headLines(provider: FixtureProvider, fileId: string): Promise<Array<string>> {
	const { newBlob } = fileOf(await filesOf(provider), fileId);
	return splitLines(given(await provider.text(newBlob ?? ""), `text for ${fileId}`));
}

/** Each finding's ID with its one anchor. */
const findingsOf = ({ review }: FixtureProvider): Array<{ id: string; anchor: Anchor }> =>
	review.evidence.map(({ id, anchors }) => ({ id, anchor: given(anchors[0], `anchor of ${id}`) }));

const lineOf = ({ target }: Anchor): number =>
	given(target.kind === "lines" ? target.startLine : undefined, "line anchor");

const twoReviews = ["pr-482", "scale/anchors"] as const;

test("T1: #482 touches 8 subsystems of 6 systems with 18 files, each with one owner", async () => {
	const provider = await openFixture("pr-482");
	const { files, totals } = await ownershipOf(provider);

	expect(files).toHaveLength(18);
	expect(totals).toMatchObject({ files: 18, single: 18, several: 0, none: 0 });
	expect(files.every((file) => file.systemIds.length === 1)).toBe(true);
	expect(Object.values(totals.bySystem)).toHaveLength(6);
	expect(Object.values(totals.bySystem).every((count) => count > 0)).toBe(true);
	expect(Object.values(totals.bySubsystem).filter((count) => count > 0)).toHaveLength(8);
});

test("T2: a finding of #482 is on a line with text, on the new side of a changed file", async () => {
	const provider = await openFixture("pr-482");
	const findings = findingsOf(provider);

	expect(findings).toHaveLength(3);
	for (const { id, anchor } of findings) {
		expect(anchor.target, id).toMatchObject({ kind: "lines", side: "new" });
		const lines = await headLines(provider, anchor.fileId);
		expect(lines[lineOf(anchor) - 1], id).toMatch(/\S/);
	}
});

test("T3: every edge of #482 is in one row at each level, in its own direction", async () => {
	const provider = await openFixture("pr-482");
	const { systems, subsystems } = provider.review.manifest;
	const edges = changedEdges(provider.review.manifest);
	const owners = await ownershipOf(provider);
	// With no ownership, each file is its own endpoint.
	const alone = resolveOwnership({ systems, subsystems, files: [] });
	const ownerOf = new Map(owners.files.map((file) => [file.fileId, file]));
	const levels: Array<[Array<AggregateEdge>, (fileId: string) => string | undefined]> = [
		[aggregateEdges(edges, alone, "subsystem").edges, (fileId) => fileId],
		[
			aggregateEdges(edges, owners, "subsystem").edges,
			(fileId) => ownerOf.get(fileId)?.subsystemIds[0],
		],
		[aggregateEdges(edges, owners, "system").edges, (fileId) => ownerOf.get(fileId)?.systemIds[0]],
	];

	expect(edges).toHaveLength(19);
	for (const [rows, endpointOf] of levels) {
		expect(rows.flatMap((row) => row.pairs)).toHaveLength(edges.length);
		for (const { id, sourceFileId, target } of edges) {
			const targetFileId = given(target.kind === "file" ? target.fileId : undefined, "target");
			const holding = rows.filter((row) => row.pairs.some((pair) => pair.edgeId === id));
			expect(holding, id).toHaveLength(1);
			expect(holding[0], id).toMatchObject({
				source: { id: endpointOf(sourceFileId) },
				target: { id: endpointOf(targetFileId) },
			});
			expect(holding[0]?.pairs, id).toContainEqual({ edgeId: id, sourceFileId, targetFileId });
		}
	}
});

test("T15: the #46420 equivalent keeps its totals, and its finding resolves", async () => {
	const provider = await openFixture("scale/anchors");
	const { totals } = await ownershipOf(provider);

	expect(totals.files).toBe(17);
	expect(Object.values(totals.bySystem).filter((count) => count > 0)).toHaveLength(3);
	expect(Object.values(totals.bySubsystem).filter((count) => count > 0)).toHaveLength(5);
	const findings = findingsOf(provider);
	expect(findings).toHaveLength(1);
	for (const { anchor } of findings) {
		expect(await resolvedIn(provider, anchor)).toEqual(anchor);
	}
});

test("T23: each finding of the two reviews has a line of its own", async () => {
	const places: Array<string> = [];
	for (const name of twoReviews) {
		const provider = await openFixture(name);
		for (const { id, anchor } of findingsOf(provider)) {
			const resolved = await resolvedIn(provider, anchor);
			expect(resolved, id).toEqual(anchor);
			expect(resolved.state, id).toBe("current");
			places.push(`${name} ${resolved.fileId}:${lineOf(resolved)}`);
		}
	}

	expect(places).toHaveLength(4);
	expect(new Set(places).size).toBe(4);
});

test("T24: a finding belongs to one file and to the new side, and may share its line", async () => {
	const flowkit = await openFixture("pr-482");
	const files = await filesOf(flowkit);
	const findings = findingsOf(flowkit);

	for (const { id, anchor } of findings) {
		// A second finding on the same line resolves like the first.
		expect(await resolvedIn(flowkit, structuredClone(anchor)), id).toEqual(anchor);
		const others = files.filter((file) => file.fileId !== anchor.fileId);
		let tried = 0;
		for (const { newBlob } of others) {
			const text = await flowkit.text(newBlob ?? "");
			if (text !== undefined) {
				const blob = { id: newBlob ?? "", lines: splitLines(text) };
				expect((await resolveAnchor(anchor, blob)).state, id).toBe("obsolete");
				tried += 1;
			}
		}
		expect(tried, id).toBe(17);
	}

	const lantern = await openFixture("scale/patterns");
	const page = fileOf(await filesOf(lantern), "file_page_001");
	const anchor = await anchorAt(lantern, page, 3);
	expect((await resolvedIn(lantern, anchor)).state).toBe("current");
	const old = given(await lantern.text(page.oldBlob ?? ""), "old text");
	const onOldText = { id: page.oldBlob ?? "", lines: splitLines(old) };
	expect((await resolveAnchor(anchor, onOldText)).state).toBe("obsolete");
});

/** How many of each owner's changed files a reviewer has marked, by subsystem and by system. */
async function progressOf(provider: FixtureProvider, reviewed: Array<string>) {
	const files = await filesOf(provider);
	const all = await ownershipOf(provider, files);
	const done = await ownershipOf(
		provider,
		files.filter((file) => reviewed.includes(file.fileId)),
	);
	return (level: keyof Pick<Ownership["totals"], "bySubsystem" | "bySystem">, id: string) => [
		done.totals[level][id],
		all.totals[level][id],
	];
}

test("T32: progress counts every file of an owner, and an undo takes it back", async () => {
	const flowkit = await openFixture("pr-482");
	const execution = (await filesOf(flowkit)).filter((file) =>
		file.ownerIds.includes("sub_execution"),
	);
	expect(execution.map((file) => file.newPath)).toContain("src/execution/executor.test.ts");
	const butTheTest = execution.flatMap(({ fileId }) =>
		fileId === "file_executor_test" ? [] : [fileId],
	);
	expect((await progressOf(flowkit, butTheTest))("bySubsystem", "sub_execution")).toEqual([5, 6]);
	expect((await progressOf(flowkit, butTheTest))("bySystem", "sys_core")).toEqual([5, 6]);

	const { provider, scope, apply, undo } = await batches();
	const examples = async () => {
		const active = (await marksOf(provider, scope)).filter(isActive);
		const progress = await progressOf(
			provider,
			active.map((mark) => mark.fileId),
		);
		return progress("bySubsystem", "sub_examples");
	};
	expect(await examples()).toEqual([1, 131]);
	await apply(0, "a");
	expect(await examples()).toEqual([131, 131]);
	await undo("a");
	expect(await examples()).toEqual([1, 131]);
});

/** A trace over a recorded review, and every file it stops at or falls back to. */
async function traceOf(
	name: FixtureName,
	entryPointIds: Array<string>,
	testFileIds: Array<string> = [],
): Promise<{ files: Array<FileChange>; trace: Trace; covered: Array<string> }> {
	const provider = await openFixture(name);
	const { comparison, edges } = provider.review.manifest;
	const files = await filesOf(provider);
	const trace = traceOrder(
		{ comparisonId: comparison.id, files, edges, entryPointIds, testFileIds },
		{ id: "path_1", question: "What does this change do?" },
	);
	const covered = [
		...trace.path.stops.map((stop) => stop.fileId),
		...trace.fallback.flatMap((group) => group.fileIds),
	];
	return { files, trace, covered };
}

const idsOf = (files: Array<FileChange>): Array<string> => files.map((file) => file.fileId).sort();

test("T33: a trace and its fallback hold every changed file once, each stop with a reason", async () => {
	const traces = [
		await traceOf("pr-482", ["file_workflows"], ["file_executor_test"]),
		await traceOf(
			"scale/anchors",
			["file_plans_route", "file_tracking_route"],
			["file_route_planner_test", "file_status_feed_test"],
		),
	];

	for (const { files, trace, covered } of traces) {
		expect([...covered].sort()).toEqual(idsOf(files));
		expect(trace.path.stops.length).toBeGreaterThan(5);
		for (const { fileId, anchor, reason } of trace.path.stops) {
			expect(reason, fileId).toMatch(/\w/);
			expect(anchor, fileId).toMatchObject({ fileId, blob: fileOf(files, fileId).newBlob });
		}
	}
});

test("T35: an anchor follows its own lines, and never an old line number", async () => {
	const provider = await openFixture("pr-482");
	// The third finding is on line 2, so a line added at the top would be inside its context.
	const findings = findingsOf(provider).filter(({ anchor }) => lineOf(anchor) > CONTEXT_LINES);
	expect(findings).toHaveLength(2);
	for (const { id, anchor } of findings) {
		const lines = await headLines(provider, anchor.fileId);
		const line = lineOf(anchor);

		const pushedDown = { id: "a".repeat(40), lines: ["// One.\n", "// Two.\n", ...lines] };
		const followed = await resolveAnchor(anchor, pushedDown);
		expect(followed, id).toMatchObject({
			blob: pushedDown.id,
			state: "current",
			target: { startLine: line + 2, endLine: line + 2 },
		});

		const rewritten = {
			id: "b".repeat(40),
			lines: lines.map((old, index) => (index === line - 1 ? "// Rewritten.\n" : old)),
		};
		expect(rewritten.lines.length, id).toBeGreaterThanOrEqual(line);
		expect(await resolveAnchor(anchor, rewritten), id).toEqual({ ...anchor, state: "obsolete" });
	}
});

test("T36: three behavior changes of one file each have a section, a text and a line", async () => {
	const provider = await openFixture("scale/anchors");
	const changes = provider.review.behaviorChanges.filter(
		(change) => change.entity.id === "file_route_planner",
	);

	expect(changes).toHaveLength(3);
	expect(new Set(changes.map((change) => change.sectionId)).size).toBe(3);
	expect(new Set(changes.map((change) => change.proposedText)).size).toBe(3);
	const lines: Array<number> = [];
	for (const { id, anchors } of changes) {
		expect(anchors, id).toHaveLength(1);
		const resolved = await resolvedIn(provider, given(anchors[0], `anchor of ${id}`));
		expect(resolved, id).toMatchObject({ fileId: "file_route_planner", state: "current" });
		lines.push(lineOf(resolved));
	}
	expect(new Set(lines)).toEqual(new Set([76, 82, 147]));
});

test("T42: the #415 equivalent keeps all 340 files, and a trace loses none", async () => {
	const { files, trace, covered } = await traceOf("scale/patterns", ["file_module_001"]);

	expect(new Set(files.map((file) => file.fileId)).size).toBe(340);
	expect(new Set(files.map((file) => file.newPath)).size).toBe(340);
	expect(trace.path.stops.map((stop) => stop.fileId)).toEqual(["file_module_001"]);
	expect(covered).toHaveLength(340);
	expect([...covered].sort()).toEqual(idsOf(files));
});

/** The provider with one blob's lines edited. */
const withLines = (
	provider: FixtureProvider,
	edited: string | null,
	edit: (lines: Array<string>) => Array<string>,
): FixtureProvider => ({
	...provider,
	text: async (blob) => {
		const text = await provider.text(blob);
		return text === undefined || blob !== edited ? text : edit(splitLines(text)).join("");
	},
});

test("T43: a group holds exact changes only, and one more edit makes a match an exception", async () => {
	const provider = await openFixture("scale/patterns");
	const groups = (await patternsOf(provider)).map(({ matches }) => [
		matches.length,
		matches.reduce((sum, match) => sum + match.occurrences, 0),
	]);
	expect(groups).toEqual([
		[131, 178],
		[33, 304],
	]);

	const { newBlob } = fileOf(await filesOf(provider), "file_output_001");
	const edits: Array<(lines: Array<string>) => Array<string>> = [
		(lines) => [...lines, "One more line.\n"],
		(lines) => ["Checked 2 pages.\n", ...lines.slice(1)],
	];
	for (const edit of edits) {
		const [links] = await patternsOf(withLines(provider, newBlob, edit));
		expect(links?.matches).toHaveLength(130);
		expect(links?.exceptions).toEqual([
			{ fileId: "file_output_001", reason: exceptionReasons.extra },
		]);
	}
});

/** A line anchor at one line of a changed file's new side. */
async function anchorAt(
	provider: FixtureProvider,
	file: FileChange,
	line: number,
): Promise<Anchor> {
	return {
		comparisonId: provider.review.manifest.comparison.id,
		fileId: file.fileId,
		blob: given(file.newBlob, "new blob"),
		state: "current",
		target: {
			kind: "lines",
			side: "new",
			startLine: line,
			endLine: line,
			contextDigest: await contextDigest(await headLines(provider, file.fileId), line, line),
		},
	};
}

/** The #415 equivalent with its groups, ready to mark one as a batch and to undo it. */
async function batches() {
	const provider = await openFixture("scale/patterns");
	const files = await filesOf(provider);
	const patterns = await patternsOf(provider);
	const scope = given(provider.review.marks[0], "mark");
	const { comparisonId } = scope;
	return {
		provider,
		scope,
		apply: async (index: number, batchId: string) => {
			const pattern = given(patterns[index], `pattern ${index}`);
			const { manifestDigest } = pattern;
			const request = { ...requestOf(scope, `op_apply_${batchId}`), batchId, manifestDigest };
			const result = await applyBatch(request, { pattern, files }, provider);
			return result.ok ? result.inserted.length : result.reason;
		},
		undo: (batchId: string, store: Parameters<typeof undoBatch>[1] = provider) =>
			undoBatch({ ...requestOf(scope, `op_undo_${batchId}`), batchId, comparisonId }, store),
	};
}

test("T44: an undo takes back its own batch only, after the marks were stored and read", async () => {
	const { provider, scope, apply, undo } = await batches();
	expect(await apply(0, "first")).toBe(130);
	expect(await apply(0, "again")).toBe(0);
	expect(await apply(1, "pages")).toBe(33);

	const stored = JSON.stringify(await marksOf(provider, scope));
	const store = memoryMarkStore(JSON.parse(stored));
	const active = () => store.marks(scope).filter(isActive);
	expect(active()).toHaveLength(164);
	expect((await undo("again", store)).removed).toEqual([]);
	expect((await undo("first", store)).removed).toHaveLength(130);
	expect(active()).toHaveLength(34);
	expect((await undo("pages", store)).removed).toHaveLength(33);
	expect(active()).toEqual([scope]);
});

test("carry: C10 on the #46420 equivalent, no anchor on a deleted or moved line goes to another line", async () => {
	const provider = await openFixture("scale/anchors");
	const { evidence, behaviorChanges } = provider.review;
	const anchored = new Set(
		[...evidence, ...behaviorChanges].flatMap(({ anchors }) => anchors.map(({ fileId }) => fileId)),
	);
	expect(anchored.size).toBe(2);
	const files = await filesOf(provider);
	let tried = 0;
	for (const fileId of anchored) {
		const lines = await headLines(provider, fileId);
		for (const [index, line] of lines.entries()) {
			const anchor = await anchorAt(provider, fileOf(files, fileId), index + 1);
			const without = lines.filter((_, at) => at !== index);
			// As far away as it can go, so no other line stands where it was.
			const end = index < lines.length / 2 ? without.length : 0;
			const moved = [...without.slice(0, end), line, ...without.slice(end)];
			for (const { edited, place } of [
				{ edited: without, place: undefined },
				{ edited: moved, place: end + 1 },
			]) {
				const blob = { id: "d".repeat(40), lines: edited };
				for (const resolved of [
					await resolveAnchor(anchor, blob),
					...(await resolveAnchors([anchor], lines, blob)),
				]) {
					if (resolved.state === "current") {
						expect(lineOf(resolved), `${fileId}:${index + 1}`).toBe(place);
					}
				}
			}
			tried += 1;
		}
	}
	expect(tried).toBe(185);
});
