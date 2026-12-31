import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { afterEach, beforeEach, expect, test } from "vitest";

import { engineRuns, temporaryFolder, written } from "./test-support";

/** Long enough for `written` to look at a file several times. */
const WAIT_MS = 100;

let folder: string;
let remove: () => void;
beforeEach(() => {
	({ folder, remove } = temporaryFolder());
});
afterEach(() => remove());

const write = (name: "pid" | "read", text: string) => writeFileSync(join(folder, name), text);

test("an empty `pid` file is no engine that runs", () => {
	write("pid", "");
	expect(engineRuns(folder)).toBe(false);
});

test("a `pid` file is written once it holds an ID", async () => {
	write("pid", "");
	let done = false;
	const wait = written(folder, "pid").then(() => {
		done = true;
	});
	await sleep(WAIT_MS);
	expect(done).toBe(false);
	write("pid", String(process.pid));
	await wait;
	expect(engineRuns(folder)).toBe(true);
});

test("a `read` file is written while it's empty", async () => {
	write("read", "");
	await written(folder, "read");
});
