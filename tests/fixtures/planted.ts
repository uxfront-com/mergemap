import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { onTestFinished } from "vitest";

import { problems } from "../fixtures";
import type { Problem } from "../fixtures";

const root = join(import.meta.dirname, "../..");

/** A temporary copy of `fixtures/`, as a root of its own. */
export function copyOfFixtures(): string {
	const copy = mkdtempSync(join(tmpdir(), "mergemap-fixtures-"));
	onTestFinished(() => rmSync(copy, { recursive: true }));
	cpSync(join(root, "fixtures"), join(copy, "fixtures"), { recursive: true });
	return copy;
}

/** How a file's content changes. */
export type Edit = (content: string) => string;

/** A file's new content, how its content changes, or null for a file taken away. */
export type Change = string | Edit | null;

/** The problems in a temporary copy of `fixtures/` with the changes planted in it. */
export function problemsWith(changes: Record<string, Change>): Promise<Array<Problem>> {
	const copy = copyOfFixtures();
	for (const [file, change] of Object.entries(changes)) {
		const path = join(copy, file);
		if (change === null) {
			rmSync(path);
			continue;
		}
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, typeof change === "string" ? change : change(readFileSync(path, "utf8")));
	}
	return problems(copy);
}

/** A JSON document with an edit made to it. */
export const edited =
	<T>(edit: (document: T) => void): Edit =>
	(content) => {
		const document = JSON.parse(content) as T;
		edit(document);
		return JSON.stringify(document);
	};
