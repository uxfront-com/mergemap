import { mkdirSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryFolder } from "@mergemap/git/test-support";
import { expect, test } from "vitest";

import { CommandError } from "./error";
import { indexWarnings, readIndexFiles } from "./index-files";

const commit = "0123456789abcdef0123456789abcdef01234567";

test("an index is read with its name and the full commit ID saved beside it", () => {
	const path = join(temporaryFolder(), "index.scip");
	writeFileSync(path, Buffer.from([0xff, 0]));
	const read = () => readIndexFiles([path])[0];
	expect(read()).toEqual({ name: "index.scip", commit: null, content: Buffer.from([0xff, 0]) });
	for (const [saved, found] of [
		[`${commit}\n`, commit],
		[` ${commit.toUpperCase()}\r\n`, commit],
		[commit.padEnd(64, "0"), commit.padEnd(64, "0")],
		["HEAD\n", null],
		[commit.slice(0, 12), null],
		[`${commit}\n${commit}\n`, null],
		["", null],
	] as const) {
		writeFileSync(`${path}.commit`, saved);
		expect(read()?.commit, saved).toBe(found);
	}
});

test("an index over the limit isn't read into memory", () => {
	const path = join(temporaryFolder(), "index.scip");
	writeFileSync(path, "");
	truncateSync(path, 128 * 1024 * 1024 + 1);
	expect(readIndexFiles([path])).toEqual([
		{ name: "index.scip", commit: null, content: "truncated" },
	]);
});

test("an index or a commit file that can't be read ends the command", () => {
	const folder = temporaryFolder();
	const path = join(folder, "index.scip");
	expect(() => readIndexFiles([path])).toThrow(CommandError);
	expect(() => readIndexFiles([path])).toThrow(`The index ${path} can't be read. ENOENT`);
	expect(() => readIndexFiles([folder])).toThrow("It isn't a file.");
	writeFileSync(path, "");
	mkdirSync(`${path}.commit`);
	expect(() => readIndexFiles([path])).toThrow(`${path}.commit can't be read. EISDIR`);
});

test("only what the engine says of an index is a warning about one", () => {
	const unsigned = { type: "diagnostic", requestId: "req_1", severity: "warning" } as const;
	const messages = ["typescript", "scip"].map((id) => ({
		...unsigned,
		message: `From ${id}.`,
		producer: { id, version: "1" },
	}));
	expect(indexWarnings([...messages, { ...unsigned, message: "From nobody." }])).toEqual([
		"From scip.",
	]);
});
