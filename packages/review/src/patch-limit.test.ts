import { expect, test } from "vitest";

import { filePatch } from "./patch";
import { fileChange, sourceProvider } from "./test-support";

const { oldBlob, newBlob } = fileChange("a");
const patchOf = (oldText: string, newText: string) =>
	filePatch(
		fileChange("a"),
		"cmp_1",
		sourceProvider({ [oldBlob ?? ""]: oldText, [newBlob ?? ""]: newText }),
	);
const LIMIT = 500_000;
const MEBIBYTE = 1024 * 1024;

test.each([
	["10 MiB of empty lines", "", "\n".repeat(10 * MEBIBYTE)],
	["10 MiB of short lines on each side", "a\n".repeat(5 * MEBIBYTE), "b\n".repeat(5 * MEBIBYTE)],
])("line limit: C8 %s is truncated in under 500 ms", async (_, before, after) => {
	const start = performance.now();
	const { content } = await patchOf(before, after);
	const time = performance.now() - start;
	// Never compared whole: a failure would print millions of lines.
	expect(content.kind === "hunks" ? "hunks" : content.reason).toBe("truncated");
	expect(time).toBeLessThan(500);
});

test("line limit: C8 as many lines as the limit, on both sides together, have a diff", async () => {
	const half = "a\n".repeat(LIMIT / 2);
	expect((await patchOf(half, half)).content).toEqual({ kind: "hunks", hunks: [] });
	expect((await patchOf(half, `${half}a`)).content.kind).toBe("unavailable");
});
