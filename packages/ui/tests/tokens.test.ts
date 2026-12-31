import { expect, test } from "vitest";

import { generateTokens } from "../scripts/tokens";
import { signals } from "../src/signals";
import { tokens } from "../src/tokens";

const groups = [
	"focus",
	"motion",
	"typography",
	"spacing",
	"added",
	"removed",
	"severity",
	"terrain",
];

const color = /^#[0-9a-f]{6}$/;

test("tokens: every group reaches the stylesheet", async () => {
	// Fresh output, since a deleted group stays in the committed file until the next generate.
	const css = await generateTokens();
	expect(groups.filter((group) => !css.includes(`--ui--${group}--`))).toEqual([]);
});

test("tokens: the palette is plain data", () => {
	expect(typeof document).toBe("undefined");
	expect(new Set(Object.keys(tokens.terrain))).toEqual(
		new Set([
			"background",
			"border",
			"borderActive",
			"contour",
			"contourMajor",
			"edge",
			"edgeActive",
			"edgeAdded",
			"edgeEvidence",
			"edgeRemoved",
			"fill",
			"point",
			"pointActive",
		]),
	);
	for (const value of Object.values(tokens.terrain)) {
		expect(value).toMatch(color);
	}
});

test("signals: every color with a meaning has a label and a mark", () => {
	const meanings = [...Object.keys(tokens.severity), "added", "removed"];
	expect(new Set(Object.keys(signals))).toEqual(new Set(meanings));
	const labels = Object.values(signals).map(({ label }) => label.trim());
	const marks = Object.values(signals).map(({ mark }) => mark.trim());
	expect([...labels, ...marks]).not.toContain("");
	expect(new Set(labels).size).toBe(labels.length);
	expect(new Set(marks).size).toBe(marks.length);
});
