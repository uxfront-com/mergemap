import type { FileChange } from "@mergemap/contracts";
import { expect, test } from "vitest";

import { filesInLatest } from "./same-files";
import { standIns } from "./stand-ins";

const change = (fileId: string, oldPath: string | null, newPath: string | null): FileChange => ({
	fileId,
	oldPath,
	newPath,
	oldBlob: oldPath === null ? null : "a".repeat(40),
	newBlob: newPath === null ? null : "b".repeat(40),
	oldMode: oldPath === null ? null : "100644",
	newMode: newPath === null ? null : "100644",
	status: "modified",
	patch: "complete",
	patchDigest: `sha256:${"5".repeat(64)}`,
	ownerIds: [],
	coverage: "complete",
});
const match = (before: Array<FileChange>, latest: Array<FileChange>) =>
	filesInLatest({ files: before }, { files: latest });

test("C5 a file is the one the latest comparison lists under the same path, whatever its ID", () => {
	const before = [change("old_1", "a.ts", "a.ts"), change("old_2", null, "new.ts")];
	const latest = [change("x", "other.ts", "other.ts"), change("y", "a.ts", "a.ts")];
	expect(match(before, [...latest, change("z", "new.ts", "new.ts")])).toEqual({
		old_1: "y",
		old_2: "z",
	});
});

test("C5 a removed file goes by its old path, on either side", () => {
	const edited = change("edited", "a.ts", "a.ts");
	const removed = change("removed", "a.ts", null);
	expect(match([removed], [edited])).toEqual({ removed: "edited" });
	expect(match([edited], [removed])).toEqual({ edited: "removed" });
});

test("C5 a file that was put back has no match, though another one has its text", () => {
	const copy = change("copy", "copy.ts", "copy.ts");
	expect(match([change("old", "a.ts", "a.ts")], [copy])).toEqual({});
	expect(match([change("old", "a.ts", "a.ts")], [])).toEqual({});
});

test("C5 a file that was renamed since has no match, and its old name isn't followed", () => {
	expect(match([change("old", "a.ts", "a.ts")], [change("new", "a.ts", "b.ts")])).toEqual({});
});

test("C5 a file whose name is withheld on either side has no match", () => {
	const withheld = change("withheld", standIns.file(1), standIns.file(1));
	expect(match([withheld], [withheld])).toEqual({});
	expect(match([withheld], [change("named", "a.ts", "a.ts")])).toEqual({});
	expect(match([change("named", "a.ts", "a.ts")], [withheld])).toEqual({});
	const removed = change("removed", standIns.file(2, "old"), null);
	expect(match([removed], [removed])).toEqual({});
});
