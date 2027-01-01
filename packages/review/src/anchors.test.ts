import { InvalidDocumentError, validate } from "@mergemap/contracts";
import type { Anchor, SnapshotManifest } from "@mergemap/contracts";
import { expect, onTestFinished, test, vi } from "vitest";

import { anchorAt, checkAnchor, resolveAnchor, resolveAnchors } from "./anchors";
import { contextDigest, splitLines } from "./digest";
import { comparison, digestOf, fileChange, objectId, sourceProvider } from "./test-support";

const oldBlob = objectId("1");
const newBlob = objectId("2");

/** An anchor on lines of a blob, with the digest those lines have there. */
async function anchorOn(lines: Array<string>, startLine: number, endLine: number): Promise<Anchor> {
	return {
		comparisonId: "cmp_1",
		fileId: "file_a",
		blob: oldBlob,
		state: "current",
		target: {
			kind: "lines",
			side: "new",
			startLine,
			endLine,
			contextDigest: await contextDigest(lines, startLine, endLine),
		},
	};
}

const numbered = (count: number, prefix = "line"): string =>
	Array.from({ length: count }, (_, index) => `${prefix} ${index + 1}\n`).join("");

const before = splitLines(numbered(12));

test("checkAnchor rejects an endLine before its startLine", async () => {
	const anchor = await anchorOn(before, 5, 6);
	const backwards = { ...anchor, target: { ...anchor.target, startLine: 6, endLine: 5 } };

	expect(checkAnchor(backwards)).toEqual({
		ok: false,
		issues: [{ path: "/target/endLine", message: "must be at or after startLine 6" }],
	});
});

test("checkAnchor accepts one line, a range and a file target", async () => {
	const anchor = await anchorOn(before, 5, 5);

	expect(checkAnchor(anchor)).toEqual({ ok: true, value: anchor });
	expect(checkAnchor(await anchorOn(before, 5, 6)).ok).toBe(true);
	expect(checkAnchor({ ...anchor, target: { kind: "file" } }).ok).toBe(true);
});

test("checkAnchor gives the contract's own issues for a document that is no anchor", () => {
	expect(checkAnchor({ target: { kind: "lines", startLine: 6, endLine: 5 } })).toEqual(
		validate("anchor", { target: { kind: "lines", startLine: 6, endLine: 5 } }),
	);
	expect(checkAnchor(null).ok).toBe(false);
});

test("resolveAnchor moves an anchor to the line its context digest matches", async () => {
	const anchor = await anchorOn(before, 7, 8);
	const after = splitLines(`added 1\nadded 2\n${numbered(12)}`);

	expect(await resolveAnchor(anchor, { id: newBlob, lines: after })).toEqual({
		...anchor,
		blob: newBlob,
		state: "current",
		target: { ...anchor.target, startLine: 9, endLine: 10 },
	});
});

test("resolveAnchor moves an anchor on the last line of a file, and one on the whole file", async () => {
	const last = await anchorOn(before, 12, 12);
	const all = await anchorOn(before, 1, 12);
	const added = splitLines(`added\n${numbered(12)}`);

	expect(await resolveAnchor(last, { id: newBlob, lines: added })).toEqual({
		...last,
		blob: newBlob,
		target: { ...last.target, startLine: 13, endLine: 13 },
	});
	// The whole file is one range, and it stands on another blob with the same text.
	expect(await resolveAnchor(all, { id: newBlob, lines: before })).toEqual({
		...all,
		blob: newBlob,
	});
});

test("resolveAnchor reports an anchor whose context digest matches nowhere as obsolete", async () => {
	const anchor = await anchorOn(before, 7, 7);
	// Other text stands at line 7, so only the line number could attach it there.
	const after = splitLines(numbered(12, "other"));

	expect(await resolveAnchor(anchor, { id: newBlob, lines: after })).toEqual({
		...anchor,
		blob: oldBlob,
		state: "obsolete",
	});
});

test("resolveAnchor reports an anchor on a deleted line as obsolete when the same line stands elsewhere", async () => {
	const guarded = splitLines(
		"function f(id, row) {\n\tif (!id) {\n\t\treturn null;\n\t}\n\tload(row);\n\tif (row.deleted) {\n\t\treturn null;\n\t}\n\treturn row;\n}\n",
	);
	const firstGuardDeleted = splitLines(
		"function f(id, row) {\n\tload(row);\n\tif (row.deleted) {\n\t\treturn null;\n\t}\n\treturn row;\n}\n",
	);
	const anchor = await anchorOn(guarded, 3, 3);

	expect(await resolveAnchor(anchor, { id: newBlob, lines: firstGuardDeleted })).toEqual({
		...anchor,
		state: "obsolete",
	});
});

test("resolveAnchor reports an anchor whose digest matches two ranges as outdated", async () => {
	const block = numbered(7);
	const anchor = await anchorOn(splitLines(block), 4, 4);
	const twice = splitLines(`${block}between\n${block}`);

	expect(await resolveAnchor(anchor, { id: newBlob, lines: twice })).toEqual({
		...anchor,
		state: "outdated",
	});
});

test("resolveAnchor keeps an anchor at its own lines on its own blob", async () => {
	const block = numbered(7);
	const twice = splitLines(`${block}between\n${block}`);
	// The same lines stand twice, and the anchor's own blob settles which it is on.
	const anchor = { ...(await anchorOn(twice, 12, 12)), state: "outdated" as const };

	expect(await resolveAnchor(anchor, { id: oldBlob, lines: twice })).toEqual({
		...anchor,
		state: "current",
	});
});

test("resolveAnchor never trusts its own blob's line number without the digest", async () => {
	const anchor = await anchorOn(before, 7, 7);
	const wrong = { ...anchor, target: { ...anchor.target, contextDigest: digestOf("9") } };
	const pastTheEnd = { ...anchor, target: { ...anchor.target, startLine: 40, endLine: 40 } };

	expect(await resolveAnchor(wrong, { id: oldBlob, lines: before })).toEqual({
		...wrong,
		state: "obsolete",
	});
	// Its digest still stands at line 7, so it moves there.
	expect(await resolveAnchor(pastTheEnd, { id: oldBlob, lines: before })).toEqual(anchor);
});

test("resolveAnchor reports an anchor as obsolete on an empty blob and on a shorter one", async () => {
	const anchor = await anchorOn(before, 3, 9);

	expect((await resolveAnchor(anchor, { id: newBlob, lines: [] })).state).toBe("obsolete");
	expect((await resolveAnchor(anchor, { id: newBlob, lines: before.slice(0, 5) })).state).toBe(
		"obsolete",
	);
});

test("resolveAnchor moves a file anchor to the given blob", async () => {
	const anchor: Anchor = { ...(await anchorOn(before, 1, 1)), target: { kind: "file" } };

	expect(await resolveAnchor({ ...anchor, state: "obsolete" }, { id: newBlob, lines: [] })).toEqual(
		{
			...anchor,
			blob: newBlob,
			state: "current",
		},
	);
});

test("resolveAnchor returns an anchor the contract accepts", async () => {
	const anchor = await anchorOn(before, 7, 8);
	const blobs = [
		{ id: newBlob, lines: splitLines(`added\n${numbered(12)}`) },
		{ id: newBlob, lines: splitLines(numbered(12, "other")) },
		{ id: oldBlob, lines: before },
	];

	for (const blob of blobs) {
		const resolved = await resolveAnchor(anchor, blob);
		expect(validate("anchor", resolved)).toEqual({ ok: true, value: resolved });
	}
});

test("resolveAnchor throws for an anchor whose endLine is before its startLine", async () => {
	const anchor = await anchorOn(before, 5, 6);
	const backwards = { ...anchor, target: { ...anchor.target, startLine: 6, endLine: 5 } };

	await expect(resolveAnchor(backwards, { id: oldBlob, lines: before })).rejects.toThrow(
		InvalidDocumentError,
	);
});

const manifest: SnapshotManifest = {
	schemaVersion: "6.0.0",
	snapshotId: "snap_1",
	comparison,
	analyzers: [],
	systems: [],
	subsystems: [],
	files: [
		fileChange("a"),
		fileChange("gone", { newPath: null, newBlob: null, newMode: null, status: "removed" }),
	],
	unchangedFiles: [{ fileId: "file_same", path: "same.ts", blob: objectId("7"), ownerIds: [] }],
	edges: [],
	coverage: [],
	evidenceIds: [],
};
const sources = sourceProvider({
	[oldBlob]: numbered(5),
	[newBlob]: numbered(12),
	[objectId("7")]: numbered(2),
});

test("C11: anchorAt gives a line's anchor on its side's blob, and it stands on that blob", async () => {
	for (const [side, blob, count] of [
		["old", oldBlob, 5],
		["new", newBlob, 12],
	] as const) {
		const result = await anchorAt(manifest, sources, "file_a", { side, number: count });
		const lines = splitLines(numbered(count));
		const anchor = await anchorOn(lines, count, count);
		expect(result).toEqual({
			ok: true,
			anchor: { ...anchor, blob, target: { ...anchor.target, side } },
		});
	}
});

test("C11: anchorAt gives a whole file's anchor with no text, on the base's blob once it's removed", async () => {
	const none = sourceProvider({});
	for (const [fileId, blob] of [
		["file_a", newBlob],
		["file_gone", oldBlob],
		["file_same", objectId("7")],
	] as const) {
		expect(await anchorAt(manifest, none, fileId)).toEqual({
			ok: true,
			anchor: {
				comparisonId: "cmp_1",
				fileId,
				blob,
				state: "current",
				target: { kind: "file" },
			},
		});
	}
});

test("C11: anchorAt says which part is missing: the file, the side or the line", async () => {
	const at = (fileId: string, side: "old" | "new", number: number, from = sources) =>
		anchorAt(manifest, from, fileId, { side, number });

	expect(await anchorAt(manifest, sources, "file_x")).toEqual({ ok: false, missing: "file" });
	expect(await at("file_gone", "new", 1)).toEqual({ ok: false, missing: "side" });
	for (const number of [0, -1, 1.5, 13, Number.NaN]) {
		expect(await at("file_a", "new", number)).toEqual({ ok: false, missing: "line" });
	}
	// A binary blob has no text, so it has no line either.
	expect(await at("file_a", "new", 1, sourceProvider({}))).toEqual({ ok: false, missing: "line" });
});

test("carry: C10 an anchor on a deleted line doesn't move to a copy that stood elsewhere", async () => {
	const block = numbered(7);
	const was = splitLines(`${block}between\n${block}`);
	const anchors = [
		await anchorOn(was, 4, 4),
		await anchorOn(was, 8, 8),
		await anchorOn(was, 12, 12),
	];
	// The first block's line 4 is gone, so the digest stands in one place, the copy's.
	const now = { id: newBlob, lines: was.filter((_, index) => index !== 3) };
	const states = (await resolveAnchors(anchors, was, now)).map(({ state, blob }) => [state, blob]);
	expect(states).toEqual([
		["outdated", oldBlob],
		["current", newBlob],
		// Nor can anyone tell for the copy itself.
		["outdated", oldBlob],
	]);

	// With both blocks gone, nothing is left to take for the line.
	const gone = { id: newBlob, lines: splitLines("between\n") };
	expect((await resolveAnchors(anchors.slice(0, 1), was, gone))[0]?.state).toBe("obsolete");

	// On the blob they're on, each keeps its own lines.
	expect(await resolveAnchors(anchors, was, { id: oldBlob, lines: was })).toEqual(anchors);
});

test("carry: C10 each place is hashed once for all of a file's anchors", async () => {
	const was = splitLines(numbered(200));
	const now = { id: newBlob, lines: ["added\n", ...was] };
	const anchors = await Promise.all(
		Array.from({ length: 100 }, (_, index) => anchorOn(was, index + 5, index + 5)),
	);
	const hash = vi.spyOn(crypto.subtle, "digest");
	onTestFinished(() => hash.mockRestore());

	const resolved = await resolveAnchors(anchors, was, now);

	expect(hash).toHaveBeenCalledTimes(was.length + now.lines.length);
	expect(resolved.map(({ target }) => target.kind === "lines" && target.startLine)).toEqual(
		anchors.map((_, index) => index + 6),
	);
});

test("resolveAnchors gives a whole file's anchor, and one that fits nowhere, as resolveAnchor does", async () => {
	const file: Anchor = { ...(await anchorOn(before, 1, 1)), target: { kind: "file" } };
	const anchors = [file, await anchorOn(before, 7, 8), await anchorOn(before, 5, 5)];
	for (const lines of [
		[],
		splitLines(`added\n${numbered(12)}`),
		splitLines(numbered(12, "other")),
	]) {
		const now = { id: newBlob, lines };
		const alone = await Promise.all(anchors.map((anchor) => resolveAnchor(anchor, now)));
		expect(await resolveAnchors(anchors, before, now)).toEqual(alone);
	}
	await expect(
		resolveAnchors([{ ...file, blob: "" }], before, { id: newBlob, lines: [] }),
	).rejects.toThrow(InvalidDocumentError);
});
