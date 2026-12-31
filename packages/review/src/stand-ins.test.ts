import { expect, test } from "vitest";

import { readStandIn, standIns } from "./stand-ins";

test("C4: each stand-in is read back as what it stands for", () => {
	expect(readStandIn(standIns.file(3))).toEqual({ kind: "file", position: 3, side: "current" });
	expect(readStandIn(standIns.file(12, "old"))).toEqual({
		kind: "file",
		position: 12,
		side: "old",
	});
	expect(readStandIn(standIns.systemName(1))).toEqual({ kind: "system", position: 1 });
	expect(readStandIn(standIns.subsystemName(20))).toEqual({ kind: "subsystem", position: 20 });
	expect(readStandIn(standIns.reference)).toEqual({ kind: "reference" });
});

test("C4: a stand-in keeps the form that was already sent", () => {
	expect([
		standIns.file(3),
		standIns.file(3, "old"),
		standIns.root(1),
		standIns.systemId(2),
		standIns.subsystemId(2),
	]).toEqual([
		"withheld/file-3",
		"withheld/file-3-old",
		"withheld/root-1",
		"withheld-system-2",
		"withheld-subsystem-2",
	]);
});

test.each([
	"",
	"file-3",
	"withheld/file-",
	"withheld/file-0",
	"withheld/file-03",
	"withheld/file-3.ts",
	"withheld/file-3-new",
	"withheld/file-3\n",
	"src/withheld/file-3",
	"Withheld/file-3",
	"withheld system 1",
	"Withheld system",
	"Withheld systems 1",
	"withheld-reference-1",
])("C4: %j is a name like any other", (text) => {
	expect(readStandIn(text)).toBeUndefined();
});
