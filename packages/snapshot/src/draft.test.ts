import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { readSnapshotManifest } from "@mergemap/contracts";
import type {
	AnalyzerMessage,
	Capabilities,
	DependencyEdge,
	FileSpan,
	SnapshotManifest,
} from "@mergemap/contracts";
import { openRepository } from "@mergemap/git";
import {
	clone,
	createRepository,
	everyKindOfChange,
	succeeds,
	temporaryFolder,
	useHome,
	writeProgram,
} from "@mergemap/git/test-support";
import type { TestRepository } from "@mergemap/git/test-support";
import { contextDigest, resolveAnchor, splitLines } from "@mergemap/review";
import { beforeEach, expect, test } from "vitest";

import { openDraft } from "./draft";
import type { DraftFile, SnapshotDraft } from "./draft";
import {
	answerTo,
	complete,
	coverageOf,
	draftOf,
	failed,
	fileAt,
	finished,
	imports,
	temporaryStore,
} from "./test-support";

beforeEach(() => {
	useHome();
});

/** What `git diff --raw` prints, as `[old mode, new mode, old ID, new ID, status, ...paths]`. */
const rawDiff = (repository: TestRepository, base: string, head: string) =>
	repository
		.git("diff", "--raw", "--no-abbrev", "-M", "--ignore-submodules=none", base, head)
		.split("\n")
		.map((line) => {
			const [header = "", ...paths] = line.slice(1).split("\t");
			// A type change is a modified file, and a rename also has its similarity.
			return [...header.replace(/T$/, "M").replace(/R\d+$/, "R").split(" "), ...paths];
		})
		.sort();

const asRawDiff = ({ files }: SnapshotManifest) => {
	const none = "0".repeat(40);
	const letters = { added: "A", removed: "D", modified: "M", renamed: "R" };
	return files
		.map((file) => [
			file.oldMode ?? "000000",
			file.newMode ?? "000000",
			file.oldBlob ?? none,
			file.newBlob ?? none,
			letters[file.status],
			...new Set([file.oldPath, file.newPath].filter((path) => path !== null)),
		])
		.sort();
};

test("C1 the files equal Git's own comparison", async () => {
	const { repository, base, head } = everyKindOfChange();
	const manifest = await finished(await draftOf(repository, base, head));

	expect(asRawDiff(manifest)).toEqual(rawDiff(repository, base, head));
	expect(new Set(manifest.files.map(({ status }) => status))).toEqual(
		new Set(["added", "removed", "modified", "renamed"]),
	);
	expect(manifest.files.some(({ patch }) => patch === "binary")).toBe(true);
	expect(manifest.unchangedFiles).toEqual([]);
});

test("the draft has each file of both sides, changed ones first, and one ID for a rename", async () => {
	const { repository, base, head } = everyKindOfChange();
	const draft = await draftOf(repository, base, head);
	const { files } = draft;
	const pathsOn = (side: string) => files.filter((it) => it.side === side).map((it) => it.path);
	const pathsAt = (commit: string) =>
		repository.git("ls-tree", "-r", "--name-only", commit).split("\n");

	expect(pathsOn("old").sort()).toEqual(pathsAt(base).sort());
	expect(pathsOn("new").sort()).toEqual(pathsAt(head).sort());
	expect(files.slice(-2)).toEqual([
		expect.objectContaining({ path: "same.txt", side: "old", changed: false }),
		expect.objectContaining({ path: "same.txt", side: "new", changed: false }),
	]);
	expect(files.slice(0, -2).every(({ changed }) => changed)).toBe(true);
	expect(fileAt(draft, "old", "moved/from.txt").fileId).toBe(
		fileAt(draft, "new", "moved/to.txt").fileId,
	);
	expect(fileAt(draft, "new", "same.txt").fileId).toMatch(/^file_[0-9a-f]{32}$/);
});

test("C2: each changed file of the draft has the patch of its change, and an unchanged one none", async () => {
	const { repository, base, head } = everyKindOfChange();
	const draft = await draftOf(repository, base, head);
	const changes = await (await openRepository(repository.folder)).changes({ base, head });
	const patchAt = new Map(
		changes.flatMap(({ oldPath, newPath, patch }) => [
			[`old ${oldPath}`, patch],
			[`new ${newPath}`, patch],
		]),
	);

	for (const file of draft.files) {
		expect(file.patch, file.path).toBe(patchAt.get(`${file.side} ${file.path}`));
		expect("patch" in file).toBe(file.changed);
	}
	expect(fileAt(draft, "new", "modified.txt").patch).toBe("complete");
	expect(fileAt(draft, "old", "image.bin").patch).toBe("binary");
	expect(fileAt(draft, "new", "module").patch).toBe("inaccessible");
	expect(fileAt(draft, "new", "same.txt").changed).toBe(false);
});

test("an unchanged submodule isn't a file to analyze", async () => {
	const repository = createRepository();
	const module = { mode: "160000", id: "1".repeat(40) };
	const base = repository.commit({ module, "a.txt": "a\n" });
	const head = repository.commit({ module, "a.txt": "b\n" }, base);

	expect((await draftOf(repository, base, head)).files.map(({ path }) => path)).toEqual([
		"a.txt",
		"a.txt",
	]);
});

test("C6 the same four inputs give one ID, and each one changed gives another", async () => {
	const codespace = '{ "version": 1, "systems": [] }';
	const source = createRepository();
	const base = source.commit({ "a.txt": "a\n" });
	const head = source.commit({ "a.txt": "b\n" }, base);
	const configured = source.commit({ "a.txt": "b\n", "codespace.json": codespace }, base);
	const tip = source.commit({ "a.txt": "a\n", "c.txt": "c\n" }, base);
	const otherBase = source.commit({ "a.txt": "a\n", "codespace.json": codespace });
	source.git("update-ref", "refs/heads/main", configured);
	source.git("update-ref", "refs/heads/head", head);
	source.git("update-ref", "refs/heads/tip", tip);
	source.git("update-ref", "refs/heads/other-base", otherBase);

	const snapshot = async (
		folder: string,
		{ repositoryId = "repo_1", from = base, to = head, targetTip = base, engine = "0.0.0+1" } = {},
	) => {
		const draft = await openDraft(await openRepository(folder), {
			repositoryId,
			revisions: { targetTip, base: from, head: to, method: "merge-base" },
		});
		return finished(draft, [complete(engine)]);
	};
	const first = await snapshot(clone(source).folder);
	const second = await snapshot(clone(source).folder);
	expect(second).toEqual(first);

	const others = [
		await snapshot(source.folder, { repositoryId: "repo_2" }),
		await snapshot(source.folder, { targetTip: tip }),
		await snapshot(source.folder, { to: configured }),
		await snapshot(source.folder, { engine: "0.0.0+2" }),
		await snapshot(source.folder, { from: otherBase }),
	];
	expect(new Set([first, ...others].map(({ snapshotId }) => snapshotId)).size).toBe(6);
	// A reviewer's marks are kept by comparison, so a moved target or a new engine keeps them.
	expect(others.map(({ comparison }) => comparison.id === first.comparison.id)).toEqual([
		false,
		true,
		false,
		true,
		false,
	]);
	// `codespace.json` is on the head alone in one, and on the base alone in the other.
	expect(
		others.map(
			({ comparison }) => comparison.configurationVersion === first.comparison.configurationVersion,
		),
	).toEqual([true, true, false, true, false]);
});

/** A repository with one changed file `a` and one unchanged file `b`. */
async function oneChange(before = "use b\n", after = "use b\n\n") {
	const repository = createRepository();
	const base = repository.commit({ "a.toy": before, "b.toy": "b\n" });
	const head = repository.commit({ "a.toy": after, "b.toy": "b\n" }, base);
	const draft = await draftOf(repository, base, head);
	return {
		repository,
		draft,
		old: { a: fileAt(draft, "old", "a.toy"), b: fileAt(draft, "old", "b.toy") },
		new: { a: fileAt(draft, "new", "a.toy"), b: fileAt(draft, "new", "b.toy") },
	};
}

/** The end of an answer, with the version of each analyzer. */
const completeBy = (engine: string, adapter: string): AnalyzerMessage => ({
	type: "complete",
	requestId: "req_1",
	analyzers: [
		{ id: "mergemap-engine", version: engine },
		{ id: "toy", version: adapter },
	],
});

test("C7 another version of any analyzer gives another snapshot ID", async () => {
	const { draft } = await oneChange();
	const manifests = [
		await finished(draft, [completeBy("0.0.0+1", "1")]),
		await finished(draft, [completeBy("0.0.0+2", "1")]),
		await finished(draft, [completeBy("0.0.0+1", "2")]),
	];

	expect(new Set(manifests.map(({ snapshotId }) => snapshotId)).size).toBe(3);
	expect(manifests.map(({ comparison }) => comparison.engineVersion)).toEqual([
		"0.0.0+1",
		"0.0.0+2",
		"0.0.0+1",
	]);
});

/** The line anchors of the only edge. */
const linesIn = ({ edges }: SnapshotManifest) =>
	edges.flatMap(({ anchors }) =>
		anchors.flatMap(({ blob, target }) => (target.kind === "lines" ? [{ blob, ...target }] : [])),
	);

test.each([
	["multi-byte text", "\uFEFFé one\n😀 two\nuse b\nthree\nfour\nfive\nsix\n"],
	["Windows line endings", "é\r\ntwo\r\nuse b\r\nfour\r\n"],
	["no newline at the end", "😀\n\nuse b"],
])("C8 a span becomes the lines that hold it: %s", async (_, after) => {
	const { repository, draft, new: files } = await oneChange("", after);
	const start = Buffer.from(after).indexOf("use b");
	const edge = imports(files.a, files.b, [[start, start + 5]]);
	const manifest = await finished(draft, answerTo(draft, edge));
	const lines = splitLines(after);

	expect(linesIn(manifest)).toEqual([
		{
			kind: "lines",
			blob: repository.blob(after),
			side: "new",
			startLine: 3,
			endLine: 3,
			contextDigest: await contextDigest(lines, 3, 3),
		},
	]);
	for (const anchor of manifest.edges.flatMap(({ anchors }) => anchors)) {
		expect(anchor.fileId).toBe(files.a.fileId);
		expect(anchor.comparisonId).toBe(manifest.comparison.id);
		expect(await resolveAnchor(anchor, { id: files.a.blob, lines })).toEqual(anchor);
	}
});

test("C8 a span's last line holds its last byte, and an empty span is on its own line", async () => {
	const { draft, new: files } = await oneChange("", "one\ntwo\nthree\n");
	const linesOf = async (...spans: Array<[number, number]>) => {
		const manifest = await finished(draft, answerTo(draft, imports(files.a, files.b, spans)));
		return linesIn(manifest).map(({ startLine, endLine }) => [startLine, endLine]);
	};

	expect(await linesOf([0, 3])).toEqual([[1, 1]]);
	// The newline is a line's own last byte.
	expect(await linesOf([0, 4])).toEqual([[1, 1]]);
	expect(await linesOf([0, 5])).toEqual([[1, 2]]);
	expect(await linesOf([4, 14])).toEqual([[2, 3]]);
	expect(await linesOf([4, 4])).toEqual([[2, 2]]);
	expect(await linesOf([14, 14])).toEqual([[3, 3]]);
	// In the order of the lines, and once for the same ones.
	expect(await linesOf([8, 9], [0, 1], [2, 3], [0, 9])).toEqual([
		[1, 1],
		[1, 3],
		[3, 3],
	]);
});

test("C8 evidence that points where the comparison has nothing saves nothing", async () => {
	const { draft, old, new: files } = await oneChange("", "é\n");
	const { snapshots } = await temporaryStore();
	const stranger = { ...files.a, fileId: "file_unknown" };
	for (const message of [
		imports(files.a, files.b, [[0, 4]]),
		imports(files.a, files.b, [[2, 1]]),
		imports(files.a, files.b, []),
		imports(old.a, old.b, [[0, 0]]),
		imports(stranger, files.b, [[0, 1]]),
		imports(files.a, stranger, [[0, 1]]),
		imports(files.a, files.b, [[0, 1]], { sourceFileId: files.b.fileId }),
		coverageOf(stranger),
	]) {
		await expect(draft.finish(answerTo(draft, message), snapshots)).rejects.toMatchObject({
			name: "SnapshotError",
			code: "invalid-evidence",
		});
		expect(await snapshots.latest((await finished(draft)).comparison.id)).toBeUndefined();
	}
});

test("a file only one side has is no place for the other side's evidence", async () => {
	const repository = createRepository();
	const base = repository.commit({ "a.toy": "use b\n" });
	const head = repository.commit({ "a.toy": "use b\n", "b.toy": "b\n" }, base);
	const draft = await draftOf(repository, base, head);
	const [oldA, newB] = [fileAt(draft, "old", "a.toy"), fileAt(draft, "new", "b.toy")];

	await expect(finished(draft, answerTo(draft, imports(oldA, newB, [[0, 5]])))).rejects.toThrow(
		"ends at a file its old side doesn't have",
	);
	await expect(
		finished(draft, answerTo(draft, coverageOf({ ...newB, side: "old" }))),
	).rejects.toThrow("which the old side doesn't have");
});

test("an edge into a text that can't be read saves nothing", async () => {
	const { repository, old, new: files } = await oneChange();
	const opened = await openRepository(repository.folder);
	const draft = await draftOf(repository, "0".repeat(40), "0".repeat(40), {
		...opened,
		filesAt: async () => [{ path: "a.toy", mode: "100644", blob: "f".repeat(40), size: 4 }],
		changes: async () => [],
	});
	const { a } = { ...old, ...files };

	await expect(finished(draft, answerTo(draft, imports(a, "c", [[0, 1]])))).rejects.toMatchObject({
		code: "missing-text",
	});
});

const because = (status: "partial" | "unavailable", reason: string) => ({ status, reason });
const candidate = { status: "candidate" } as const;
const available = { status: "available" } as const;
/** What the head says of a file that was read and linked whole. */
const whole = { syntax: available, semantics: available };

test("C9 an edge with one ID on both sides is one edge, with the anchors of both", async () => {
	const { draft, old, new: files } = await oneChange("use b\n", "\nuse b\n");
	const manifest = await finished(
		draft,
		answerTo(
			draft,
			imports(files.a, files.b, [[1, 6]]),
			imports(old.a, old.b, [[0, 5]]),
			imports(files.a, "missing", [[0, 1]]),
			imports(old.a, "gone", [[0, 1]]),
		),
	);

	expect(manifest.edges).toHaveLength(3);
	const sidesOf = (reference: string | undefined) =>
		linesIn({
			...manifest,
			edges: manifest.edges.filter(
				({ target }) => (target.kind === "file" ? undefined : target.reference) === reference,
			),
		}).map(({ side, startLine }) => [side, startLine]);
	expect(sidesOf(undefined)).toEqual([
		["old", 1],
		["new", 2],
	]);
	expect(sidesOf("missing")).toEqual([["new", 1]]);
	expect(sidesOf("gone")).toEqual([["old", 1]]);
	expect(manifest.edges.every((edge) => !("oldStatus" in edge))).toBe(true);
});

test("C9 an edge that one side reports twice keeps the evidence of both reports", async () => {
	const { draft, new: files } = await oneChange("", "use b\n\nuse b\n");
	const reports = [0, 7].map((start) => imports(files.a, files.b, [[start, start + 5]]));
	const manifest = await finished(draft, answerTo(draft, ...reports));

	expect(manifest.edges).toHaveLength(1);
	expect(linesIn(manifest).map(({ startLine }) => startLine)).toEqual([1, 3]);
});

test("C9 an edge whose status alone changed is one edge that says both", async () => {
	const { draft, old, new: files } = await oneChange("maybe b\n", "\nuse b\n");
	const guess = imports(old.a, old.b, [[0, 7]], candidate);
	const proof = imports(files.a, files.b, [[1, 6]]);
	const { edges } = await finished(draft, answerTo(draft, guess, proof));
	const [edge] = edges;

	expect(edges).toHaveLength(1);
	expect(edge).toMatchObject({
		id: JSON.stringify([files.a.fileId, files.b.fileId, "resolved"]),
		status: "resolved",
		oldStatus: "candidate",
	});
	expect(edge?.anchors.map(({ blob, target }) => [blob, target])).toEqual([
		[old.a.blob, expect.objectContaining({ side: "old", startLine: 1 })],
		[files.a.blob, expect.objectContaining({ side: "new", startLine: 2 })],
	]);
});

test("C9 edges that differ in more than their status stay apart", async () => {
	const { draft, old, new: files } = await oneChange("maybe b\n", "use b\n");
	const guess = (fields: Partial<DependencyEdge>) =>
		imports(old.a, old.b, [[0, 7]], { ...candidate, ...fields });
	const proof = imports(files.a, files.b, [[0, 5]]);
	for (const other of [
		guess({ kind: "calls" }),
		guess({ producer: { id: "counter", version: "1.0.0" } }),
		guess({ target: { kind: "unresolved", reference: files.b.fileId } }),
	]) {
		const { edges } = await finished(
			draft,
			answerTo(draft, other, proof, coverageOf(files.a, whole)),
		);
		expect(edges).toHaveLength(2);
		expect(edges.every((edge) => edge.oldStatus === undefined)).toBe(true);
	}
});

test("C9 a guess beside a proven link on the base leaves the proven one unchanged", async () => {
	const { draft, old, new: files } = await oneChange("use b maybe b\n", "use b\n");
	const { edges } = await finished(
		draft,
		answerTo(
			draft,
			imports(old.a, old.b, [[6, 13]], candidate),
			imports(old.a, old.b, [[0, 5]]),
			imports(files.a, files.b, [[0, 5]]),
			coverageOf(files.a, whole),
		),
	);

	expect(
		edges.map(({ status, oldStatus, anchors }) => [status, oldStatus, anchors.length]),
	).toEqual([
		["candidate", undefined, 1],
		["resolved", undefined, 2],
	]);
});

/** The facts of one import with the reference it comes from, which starts its file. */
function reads(...given: Parameters<typeof imports>): AnalyzerMessage {
	const message = imports(...given);
	const [, target, spans] = given;
	const name = typeof target === "string" ? target : "b";
	return message.type === "facts"
		? {
				...message,
				references: spans.map(([start, end]) => ({ kind: "import", name, span: { start, end } })),
			}
		: message;
}
/** The facts of a file whose import has no link, since nothing says where it leads. */
const mentions = (source: DraftFile): AnalyzerMessage => {
	const message = reads(source, "b", [[0, 5]]);
	return message.type === "facts" ? { ...message, edges: [] } : message;
};
/** Each edge's target, its status on the base where it differs, its status and its sides. */
const asRead = ({ edges }: SnapshotManifest) =>
	edges
		.map(({ status, oldStatus = "-", target, anchors }) => {
			const sides = anchors.map((it) => (it.target.kind === "lines" ? it.target.side : ""));
			return `${target.kind} ${oldStatus}/${status} ${sides.join()}`;
		})
		.sort();

test("C12 the head can't confirm a link whose file it didn't link, whose import leads nowhere, or whose text it read in part", async () => {
	const { draft, old, new: files } = await oneChange();
	const link = reads(old.a, old.b, [[0, 5]]);
	const nowhere = reads(old.a, "gone", [[0, 5]]);
	const partial = because("partial", "Part of it.");
	const inHead = (...messages: Array<AnalyzerMessage>) =>
		finished(draft, [link, nowhere, ...messages, complete()]);
	const unknown = "file resolved/unresolved old";
	const lost = "unresolved -/unresolved old";

	// Nothing linked the file, or no record says that anything did.
	const unlinked = { ...whole, semantics: because("unavailable", "It failed.") };
	expect(asRead(await inHead(coverageOf(files.a, unlinked)))).toEqual([unknown, lost]);
	expect(asRead(await inHead())).toEqual([unknown, lost]);
	// The import is there and has no link, whatever the file says of itself.
	expect(asRead(await inHead(mentions(files.a), coverageOf(files.a, whole)))).toEqual([unknown]);
	const astray = reads(files.a, "b", [[0, 5]]);
	expect(
		asRead(await inHead(astray, coverageOf(files.a, { ...whole, semantics: partial }))),
	).toEqual([unknown, "unresolved -/unresolved new"]);
	// The import may be in the part that wasn't read.
	const cut = { syntax: partial, semantics: partial };
	expect(asRead(await inHead(coverageOf(files.a, cut)))).toEqual([unknown, lost]);
});

test("C13 a link that the head can confirm is gone reads as removed, and a gap that is gone isn't there", async () => {
	const { draft, old, new: files } = await oneChange();
	const link = reads(old.a, old.b, [[0, 5]]);
	const nowhere = reads(old.a, "gone", [[0, 5]]);
	const removed = "file -/resolved old";
	const without = [link, nowhere, coverageOf(files.a, whole), complete()];
	expect(asRead(await finished(draft, without))).toEqual([removed]);

	// The same import leads elsewhere, so the old link is gone.
	const moved = reads(files.a, files.a, [[0, 5]]);
	const elsewhere = [link, moved, coverageOf(files.a, whole), complete()];
	expect(asRead(await finished(draft, elsewhere))).toEqual([
		"file -/resolved new",
		"file -/resolved old",
	]);
});

/** A reference of one letter, and the file it's in. */
const named = (source: DraftFile, name: string, start: number, kind: "import" | "call") => ({
	source,
	reference: { kind, name, span: { start, end: start + 1 } },
});

test("a name of a link that is gone counts as removed only from a file read whole, with no new gap of its kind", async () => {
	const { draft, old, new: files } = await oneChange();
	// Two names lead to one file. On the head, `b` leads elsewhere and `c` is gone.
	const facts = (
		target: DraftFile | string,
		...given: Array<ReturnType<typeof named>>
	): Array<AnalyzerMessage> =>
		given.map(({ source, reference }) => {
			const message = imports(source, target, [[reference.span.start, reference.span.end]]);
			return message.type === "facts" ? { ...message, references: [reference] } : message;
		});
	const read = async (coverage: Partial<Capabilities>, ...more: Array<AnalyzerMessage>) =>
		asRead(
			await finished(draft, [
				...facts(old.b, named(old.a, "b", 0, "import"), named(old.a, "c", 2, "import")),
				...facts(files.a, named(files.a, "b", 0, "import")),
				...more,
				coverageOf(files.a, { ...whole, ...coverage }),
				complete(),
			]),
		).filter((edge) => /^file .* old$/.test(edge));

	const removed = ["file -/resolved old"];
	const unknown = ["file resolved/unresolved old"];
	expect(await read({})).toEqual(removed);
	expect(await read({ syntax: because("partial", "Part of it.") })).toEqual(unknown);
	const gapOf = (kind: "import" | "call") => facts("d", named(files.a, "d", 2, kind));
	expect(await read({}, ...gapOf("import"))).toEqual(unknown);
	expect(await read({}, ...gapOf("call"))).toEqual(removed);
	// A new import that leads to a file is no gap.
	expect(await read({}, ...facts(files.a, named(files.a, "d", 2, "import")))).toEqual(removed);
});

test("in a file read in part, a link at no reference is unknown, and a gap whose name now leads to a file isn't there", async () => {
	const { draft, old, new: files } = await oneChange();
	const partial = because("partial", "Part of it.");
	const cut = coverageOf(files.a, { syntax: partial, semantics: partial });
	const read = async (...messages: Array<AnalyzerMessage>) =>
		asRead(await finished(draft, [...messages, cut, complete()]));

	expect(await read(imports(old.a, old.b, [[0, 5]]))).toEqual(["file resolved/unresolved old"]);
	const repaired = reads(files.a, files.b, [[0, 5]]);
	expect(await read(reads(old.a, "b", [[0, 5]]), repaired)).toEqual(["file -/resolved new"]);
});

test("C13 the links of a file that the head deleted read as removed", async () => {
	const repository = createRepository();
	const base = repository.commit({ "a.toy": "use b\n", "b.toy": "b\n" });
	const head = repository.commit({ "b.toy": "b\n" }, base);
	const draft = await draftOf(repository, base, head);
	const [a, b] = [fileAt(draft, "old", "a.toy"), fileAt(draft, "old", "b.toy")];
	const manifest = await finished(
		draft,
		answerTo(draft, reads(a, b, [[0, 5]]), reads(a, "gone", [[0, 5]])),
	);

	expect(asRead(manifest)).toEqual(["file -/resolved old"]);
});

/** What an index says of a file: where the calls at these places lead, and nothing it declares. */
function indexed(source: DraftFile, target: DraftFile, calls: Parameters<typeof imports>[2] = []) {
	const producer = { id: "index", version: "1.0.0" };
	const message = imports(source, target, calls, { id: "indexed", producer });
	return message.type === "facts"
		? { ...message, producer, edges: calls.length === 0 ? [] : message.edges }
		: message;
}

test("a link that an index borrows from an adapter's reference is new or gone only when the other side can tell", async () => {
	const { draft, old, new: files } = await oneChange();
	const first: Parameters<typeof imports>[2] = [[0, 5]];
	const before = [mentions(old.a), indexed(old.a, old.b, first), coverageOf(old.a, whole)];
	const after = [mentions(files.a), indexed(files.a, files.b, first), coverageOf(files.a, whole)];
	const read = async (...messages: Array<AnalyzerMessage>) =>
		asRead(await finished(draft, [...messages, complete()]));
	const removed = ["file -/resolved old"];
	const added = ["file -/resolved new"];
	const unknownNow = ["file resolved/unresolved old"];
	const unknownBefore = ["file unresolved/resolved new"];
	const nowhere = (source: DraftFile, target: DraftFile) => [
		mentions(source),
		indexed(source, target),
		coverageOf(source, whole),
	];

	// The other side has the reference, and no index links it there.
	expect(await read(...before, mentions(files.a), coverageOf(files.a, whole))).toEqual(unknownNow);
	expect(await read(...after, mentions(old.a), coverageOf(old.a, whole))).toEqual(unknownBefore);
	expect(await read(...before, ...nowhere(files.a, files.b))).toEqual(unknownNow);
	expect(await read(...after, ...nowhere(old.a, old.b))).toEqual(unknownBefore);
	// It was read whole and has no such reference, with an index or without one.
	expect(await read(...before, coverageOf(files.a, whole))).toEqual(removed);
	expect(await read(...after, coverageOf(old.a, whole))).toEqual(added);
	expect(await read(...before, indexed(files.a, files.b), coverageOf(files.a, whole))).toEqual(
		removed,
	);
	// An adapter links the file there by another name, even if it only guesses, so the link stayed.
	const renamed = (source: DraftFile, target: DraftFile, fields = {}) => {
		const message = imports(source, target, [[1, 5]], fields);
		return [message, indexed(source, target), coverageOf(source, whole)];
	};
	const ofIndex = async (...messages: Array<AnalyzerMessage>) => {
		const { edges } = await finished(draft, [...messages, complete()]);
		return edges
			.filter(({ producer }) => producer.id === "index")
			.map(({ oldStatus, status }) => `${oldStatus}/${status}`);
	};
	for (const fields of [{}, candidate]) {
		expect(await ofIndex(...before, ...renamed(files.a, files.b, fields))).toEqual([
			"resolved/unresolved",
		]);
		expect(await ofIndex(...after, ...renamed(old.a, old.b, fields))).toEqual([
			"unresolved/resolved",
		]);
	}
	// It wasn't read whole, so the reference may be in the rest.
	const cut = { ...whole, syntax: because("partial", "Part of it.") };
	expect(await read(...before, coverageOf(files.a, cut))).toEqual(unknownNow);
	expect(await read(...after, coverageOf(old.a, cut))).toEqual(unknownBefore);
});

const says = (linksComplete: boolean, ...message: Parameters<typeof indexed>) => ({
	...indexed(...message),
	linksComplete,
});

test("a producer that says whether its links are complete is taken at its word", async () => {
	const { draft, old, new: files } = await oneChange();
	const sides = [
		[old.a, old.b],
		[files.a, files.b],
	] as const;
	// The reference stays on both sides, so a rule for names would never be sure.
	const rest = [
		...sides.map(([source]) => mentions(source)),
		...sides.map(([source]) => coverageOf(source, whole)),
		complete(),
	];
	const read = async (base: Array<object>, head: Array<object>) =>
		asRead(await finished(draft, [...base, ...head, ...rest] as Array<AnalyzerMessage>));
	const [linked, without] = [[[0, 5]] as Array<[number, number]>, undefined];
	const base = (isComplete: boolean, calls = linked) => says(isComplete, old.a, old.b, calls);
	const head = (isComplete: boolean, calls = linked) => says(isComplete, files.a, files.b, calls);
	const noBase = (isComplete: boolean) => says(isComplete, old.a, old.b, without);
	const noHead = (isComplete: boolean) => says(isComplete, files.a, files.b, without);

	expect(await read([base(true)], [noHead(true)])).toEqual(["file -/resolved old"]);
	expect(await read([base(true)], [noHead(false)])).toEqual(["file resolved/unresolved old"]);
	expect(await read([noBase(true)], [head(true)])).toEqual(["file -/resolved new"]);
	expect(await read([noBase(false)], [head(true)])).toEqual(["file unresolved/resolved new"]);
	// One line of several that isn't sure is enough.
	expect(await read([base(true)], [noHead(true), noHead(false)])).toEqual([
		"file resolved/unresolved old",
	]);
	// What both sides have is never in doubt.
	expect(await read([base(false)], [head(false)])).toEqual(["file -/resolved old,new"]);
	// A guess at the same file goes, and the link stays.
	const guess = imports(old.a, old.b, [[0, 5]], {
		...candidate,
		producer: { id: "index", version: "1.0.0" },
		id: "guess",
	});
	const guessed = { ...guess, producer: { id: "index", version: "1.0.0" }, linksComplete: true };
	expect(await read([base(true), guessed], [head(true)])).toEqual([
		"file -/candidate old",
		"file -/resolved old,new",
	]);
});

/** A link from `a` to `b` through `api`, in a comparison that changes one file of the three. */
async function through(changed: "a" | "b" | "api" | "other") {
	const repository = createRepository();
	const before = {
		"a.toy": "use b\n",
		"api.toy": "one\ntwo\n",
		"b.toy": "b\nb\n",
		"other.toy": "",
	};
	const path = `${changed}.toy` as keyof typeof before;
	const base = repository.commit(before);
	const head = repository.commit({ ...before, [path]: `${before[path]}more\n` }, base);
	const draft = await draftOf(repository, base, head);
	const linked = (side: DraftFile["side"], via?: Array<FileSpan>) => {
		const at = (file: string) => fileAt(draft, side, file);
		const message = imports(at("a.toy"), at("b.toy"), [[0, 5]]);
		if (message.type !== "facts") {
			throw new Error("It isn't a facts message.");
		}
		const places = via ?? [
			{ fileId: at("api.toy").fileId, span: { start: 4, end: 7 } },
			{ fileId: at("b.toy").fileId, span: { start: 2, end: 3 } },
			{ fileId: at("b.toy").fileId, span: { start: 0, end: 1 } },
		];
		return { ...message, edges: message.edges.map((edge) => ({ ...edge, via: places })) };
	};
	return { draft, linked };
}

test("an edge has an anchor in each file it goes through, after those in its source", async () => {
	for (const changed of ["a", "b", "api"] as const) {
		const { draft, linked } = await through(changed);
		const { edges, unchangedFiles } = await finished(
			draft,
			answerTo(draft, linked("old"), linked("new")),
		);
		const pathOf = new Map(draft.files.map(({ fileId, path }) => [fileId, path]));
		const placed = edges.flatMap(({ anchors }) =>
			anchors.map(({ fileId, blob, target }) => {
				const line = target.kind === "lines" ? `${target.side} ${target.startLine}` : "";
				const file = draft.files.find(
					(it) => it.fileId === fileId && target.kind === "lines" && it.side === target.side,
				);
				expect(blob).toBe(file?.blob);
				return `${pathOf.get(fileId)} ${line}`;
			}),
		);
		expect(placed).toEqual([
			"a.toy old 1",
			"a.toy new 1",
			"api.toy old 2",
			"b.toy old 1",
			"b.toy old 2",
			"api.toy new 2",
			"b.toy new 1",
			"b.toy new 2",
		]);
		// Each one that an anchor names is in the review, the specification included.
		expect(unchangedFiles.map(({ path }) => path)).toEqual(
			["a.toy", "api.toy", "b.toy"].filter((path) => path !== `${changed}.toy`),
		);
	}
	const { draft, linked } = await through("other");
	const { edges } = await finished(draft, answerTo(draft, linked("old"), linked("new")));
	expect(edges).toEqual([]);
});

test("an edge through a file or a place that its side doesn't have saves nothing", async () => {
	const { draft, linked } = await through("a");
	const { snapshots } = await temporaryStore();
	const { fileId } = fileAt(draft, "new", "api.toy");
	for (const place of [
		{ fileId: "file_unknown", span: { start: 0, end: 1 } },
		{ fileId, span: { start: 0, end: 99 } },
	]) {
		const messages = answerTo(draft, linked("new", [place]));
		await expect(draft.finish(messages, snapshots)).rejects.toMatchObject({
			name: "SnapshotError",
			code: "invalid-evidence",
		});
	}
});

/** One changed file, and unchanged ones: `b`, and `count` more that hold the same line. */
async function unchangedFiles(count: number) {
	const repository = createRepository();
	const line = "use b\n";
	const paths = Array.from({ length: count }, (_, index) => `${index}.toy`);
	// One blob for all of them, since each new one takes a process of its own.
	const linked = { id: repository.blob(line) };
	const same = { "b.toy": "b\n", ...Object.fromEntries(paths.map((path) => [path, linked])) };
	const base = repository.commit({ ...same, "a.toy": line });
	const head = repository.commit({ ...same, "a.toy": `${line}\n` }, base);
	return { draft: await draftOf(repository, base, head), paths };
}

test("C19 links the change doesn't touch are left out", async () => {
	const { draft, paths } = await unchangedFiles(3);
	const [same = "", moved = "", lost = ""] = paths;
	const link = (side: "old" | "new", from: string, to: string) =>
		reads(fileAt(draft, side, from), fileAt(draft, side, to), [[0, 5]]);
	const { snapshots } = await temporaryStore();
	const { manifest, leftOutLinks } = await draft.finish(
		answerTo(
			draft,
			link("old", "a.toy", "b.toy"),
			link("new", "a.toy", "b.toy"),
			// A link to the changed file is one that the change touches.
			link("old", same, "a.toy"),
			link("new", same, "a.toy"),
			link("old", same, "b.toy"),
			link("new", same, "b.toy"),
			link("old", moved, "b.toy"),
			link("new", moved, same),
			// The head's links of this file are missing, so nothing says that they differ.
			link("old", lost, "b.toy"),
			...[same, moved].map((path) => coverageOf(fileAt(draft, "new", path), whole)),
		),
		snapshots,
	);
	const pathOf = (fileId: string) => draft.files.find((file) => file.fileId === fileId)?.path;
	const found = manifest.edges.map(({ sourceFileId, target }) =>
		[sourceFileId, target.kind === "file" ? target.fileId : ""].map(pathOf).join(" > "),
	);

	expect(found.sort()).toEqual(
		["a.toy > b.toy", `${same} > a.toy`, `${moved} > b.toy`, `${moved} > ${same}`].sort(),
	);
	expect(leftOutLinks).toBe(0);
	const listed = manifest.unchangedFiles.map(({ path }) => path);
	expect(listed.sort()).toEqual(["b.toy", same, moved].sort());
});

test("C19 at most 2,000 links between unchanged files stay, and the rest are counted", async () => {
	const { draft, paths } = await unchangedFiles(2003);
	const [a, b] = [fileAt(draft, "new", "a.toy"), fileAt(draft, "new", "b.toy")];
	const added = paths.map((path) => imports(fileAt(draft, "new", path), b, [[0, 5]]));
	const { snapshots } = await temporaryStore();
	const answer = answerTo(draft, imports(a, b, [[0, 5]]), ...added);
	const { manifest, leftOutLinks } = await draft.finish(answer, snapshots);

	// The changed file's own link takes no place of theirs.
	expect(manifest.edges).toHaveLength(2001);
	expect(manifest.edges.some(({ sourceFileId }) => sourceFileId === a.fileId)).toBe(true);
	expect(leftOutLinks).toBe(3);
	const ids = added.flatMap((it) =>
		it.type === "facts" ? it.edges.map(({ edge }) => edge.id) : [],
	);
	const kept = manifest.edges.filter(({ sourceFileId }) => sourceFileId !== a.fileId);
	expect(kept.map(({ id }) => id)).toEqual(ids.sort().slice(0, 2000));
});

test("unchanged files are asked about from the smallest on", async () => {
	const repository = createRepository();
	const same = { "a.toy": "the longest\n", "b.toy": "\n", "c.toy": "long\n" };
	const base = repository.commit({ ...same, "z.toy": "before\n" });
	const head = repository.commit({ ...same, "z.toy": "a text longer than any other\n" }, base);
	const { files } = await draftOf(repository, base, head);

	expect(files.filter(({ side }) => side === "new").map(({ path }) => path)).toEqual([
		"z.toy",
		"b.toy",
		"c.toy",
		"a.toy",
	]);
});

const capabilityNames = ["syntax", "semantics", "framework", "verification"] as const;

test("C10 each changed file has one coverage record, with a reason for what is missing", async () => {
	const { repository, base, head } = everyKindOfChange();
	const draft = await draftOf(repository, base, head);
	const silent = fileAt(draft, "new", "added.txt").fileId;
	const answer = answerTo(draft).filter(
		(it) =>
			it.type !== "coverage" ||
			it.coverage.scope.kind !== "file" ||
			it.coverage.scope.fileId !== silent,
	);
	const { files, coverage } = await finished(draft, answer);

	expect(coverage.map(({ scope }) => scope)).toEqual(
		files.map(({ fileId }) => ({ kind: "file", fileId })),
	);
	for (const { scope, capabilities } of coverage) {
		const isSilent = scope.kind === "file" && scope.fileId === silent;
		expect(capabilities.repository).toEqual({ status: "available" });
		for (const name of capabilityNames) {
			expect(capabilities[name]).toEqual({
				status: "unavailable",
				reason: isSilent
					? "The analysis didn't cover this file."
					: name === "verification"
						? "The engine runs no checks."
						: "No adapter reads this file.",
			});
		}
	}
});

test("C10 two sides that differ are partial, and the reason names its side", async () => {
	const { draft, old, new: files } = await oneChange();
	const root = (side: "old" | "new", path: string): AnalyzerMessage => {
		const message = coverageOf({ fileId: "", side }, { syntax: available });
		return message.type === "coverage"
			? { ...message, coverage: { ...message.coverage, scope: { kind: "root", path } } }
			: message;
	};
	const { coverage } = await finished(draft, [
		coverageOf(old.a, {
			syntax: available,
			semantics: because("unavailable", "Old."),
			framework: because("partial", "Same."),
			verification: because("unavailable", "Old."),
		}),
		coverageOf(files.a, {
			syntax: available,
			semantics: available,
			framework: because("unavailable", "Same."),
			verification: because("unavailable", "New."),
		}),
		root("new", "b"),
		root("old", "a"),
		root("new", "a"),
		complete(),
	]);

	expect(coverage.map(({ scope }) => scope)).toEqual([
		{ kind: "file", fileId: files.a.fileId },
		{ kind: "root", path: "a" },
		{ kind: "root", path: "b" },
	]);
	expect(coverage[0]?.capabilities).toEqual({
		repository: available,
		syntax: available,
		semantics: because("partial", "Base: Old."),
		framework: because("partial", "Same."),
		verification: because("unavailable", "Base: Old. Head: New."),
	});
	expect(coverage[1]?.capabilities.syntax).toEqual(available);
});

test("C11 each unchanged file an edge refers to is listed once, and in one list only", async () => {
	const repository = createRepository();
	const same = { "b.toy": "b\n", "c.toy": "use a\n", "d.toy": "d\n" };
	const base = repository.commit({ ...same, "a.toy": "use b\n", "gone.toy": "x\n" });
	const head = repository.commit({ ...same, "a.toy": "use b\n\n" }, base);
	const draft = await draftOf(repository, base, head);
	const at = (side: "old" | "new", path: string) => fileAt(draft, side, path);
	const { files, unchangedFiles, coverage } = await finished(
		draft,
		answerTo(
			draft,
			imports(at("new", "a.toy"), at("new", "b.toy"), [[0, 5]]),
			imports(at("new", "c.toy"), at("new", "a.toy"), [[0, 5]]),
			imports(at("old", "c.toy"), at("old", "gone.toy"), [[0, 5]]),
		),
	);

	expect(unchangedFiles.map(({ path, blob }) => [path, blob])).toEqual([
		["b.toy", repository.blob("b\n")],
		["c.toy", repository.blob("use a\n")],
	]);
	const ids = [...files, ...unchangedFiles].map(({ fileId }) => fileId);
	expect(new Set(ids).size).toBe(4);
	expect(coverage.map(({ scope }) => scope)).toEqual(
		ids.map((fileId) => ({ kind: "file", fileId })),
	);
});

/** Messages that stop with an error of their own, as a killed engine's do. */
async function* cut(draft: SnapshotDraft): AsyncGenerator<AnalyzerMessage> {
	yield* answerTo(draft).slice(0, 1);
	throw new Error("The engine was killed.");
}

test("C14 an answer that isn't whole saves nothing, and the last snapshot reads back", async () => {
	const { draft } = await oneChange();
	const { snapshots } = await temporaryStore();
	const { manifest } = await draft.finish(answerTo(draft), snapshots);
	const whole = answerTo(draft);
	const patches = () =>
		Promise.all(manifest.files.map(({ fileId }) => snapshots.patch(manifest.snapshotId, fileId)));
	const before = await patches();
	expect(before).toEqual([expect.stringContaining('"hunks"')]);
	const nameless: AnalyzerMessage = { type: "complete", requestId: "req_1", analyzers: [] };

	const broken: Array<[messages: Parameters<SnapshotDraft["finish"]>[0], error: object]> = [
		[whole.slice(0, -1), { code: "incomplete" }],
		[[], { code: "incomplete" }],
		[[...whole, ...whole.slice(0, 1)], { code: "incomplete" }],
		[[nameless], { code: "incomplete" }],
		[[...whole.slice(0, -1), failed], { code: "failed" }],
		[[failed, complete("0.0.0+2")], { code: "failed" }],
		[cut(draft), { message: "The engine was killed." }],
	];
	for (const [messages, error] of broken) {
		await expect(draft.finish(messages, snapshots)).rejects.toMatchObject(error);
		expect(await snapshots.latest(manifest.comparison.id)).toEqual(manifest);
		expect(await patches()).toEqual(before);
	}
	await expect(draft.finish([failed], snapshots)).rejects.toThrow("It ran out of memory.");
});

test("the diagnostics come back beside the manifest, from a stream as from a list", async () => {
	const { draft } = await oneChange();
	const { snapshots } = await temporaryStore();
	const diagnostic = {
		type: "diagnostic",
		requestId: "req_1",
		severity: "warning",
		message: "One import has no target.",
	} as const;
	const messages = answerTo(draft, diagnostic);
	async function* stream() {
		yield* messages;
	}
	const streamed = await draft.finish(stream(), snapshots);

	expect(streamed.diagnostics).toEqual([diagnostic]);
	expect(streamed).toEqual(await draft.finish(messages, snapshots));
	expect(readSnapshotManifest(streamed.manifest)).toEqual(streamed.manifest);
});

test("C15 nothing the repository holds runs", async () => {
	const repository = createRepository();
	const markers = temporaryFolder();
	const mark = (name: string) => `touch "${join(markers, name)}"`;
	const hooks = ["post-checkout", "pre-commit", "post-index-change", "reference-transaction"];
	const scripts = {
		install: mark("install"),
		prepare: mark("prepare"),
		test: mark("test"),
		postinstall: mark("postinstall"),
	};
	const programs = [
		...hooks.map((hook) => writeProgram(repository.folder, `.git/hooks/${hook}`, mark(hook))),
		...["filter", "textconv", "fsmonitor", "diff"].map((name) =>
			writeProgram(repository.folder, name, mark(name)),
		),
		writeProgram(repository.folder, "a.test.sh", mark("a.test.sh")),
	];
	for (const [key, value] of [
		["filter.trap.smudge", "./filter"],
		["filter.trap.clean", "./filter"],
		["diff.trap.textconv", "./textconv"],
		["diff.trap.command", "./diff"],
		["core.fsmonitor", "./fsmonitor"],
	] as const) {
		repository.git("config", key, join(repository.folder, value));
	}
	const files = {
		"package.json": JSON.stringify({ name: "trap", scripts }),
		".gitattributes": "* filter=trap diff=trap\n",
		"a.test.sh": `#!/bin/sh\n${mark("a.test.sh")}\n`,
	};

	// The trap works: each script leaves its marker when it's run by hand.
	for (const program of programs) {
		expect(succeeds(repository.folder, program)).toBe(true);
	}
	for (const [name, script] of Object.entries(scripts)) {
		expect(succeeds(repository.folder, "sh", "-c", script)).toBe(true);
		expect(existsSync(join(markers, name))).toBe(true);
	}
	expect(readdirSync(markers)).toHaveLength(programs.length + Object.keys(scripts).length);

	const base = repository.commit({});
	const head = repository.commit(files, base);
	for (const name of readdirSync(markers)) {
		succeeds(markers, "rm", name);
	}
	const draft = await draftOf(repository, base, head);
	const source = fileAt(draft, "new", "a.test.sh");
	await finished(draft, answerTo(draft, imports(source, "b", [[0, 2]])));

	expect(readdirSync(markers)).toEqual([]);
});
