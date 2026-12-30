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

/** The relative luminance WCAG 2.2 defines. */
function luminance(hex: string): number {
	const [red = 0, green = 0, blue = 0] = [1, 3, 5]
		.map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255)
		.map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
	return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first: string, second: string): number {
	const luminances = [luminance(first), luminance(second)];
	return (Math.max(...luminances) + 0.05) / (Math.min(...luminances) + 0.05);
}

const { base, focus, added, removed, severity } = tokens;
const surfaces = { page: base.page, panel: base.panel, raised: base.raised };
const text = 4.5;
const nonText = 3;

interface Pair {
	pair: string;
	colors: [string, string];
	minimum: number;
}

const onSurfaces = (name: string, value: string, minimum: number): Array<Pair> =>
	Object.entries(surfaces).map(([surface, background]) => ({
		pair: `${name} on ${surface}`,
		colors: [value, background],
		minimum,
	}));

test.each<Pair>([
	...onSurfaces("text", base.text, text),
	...onSurfaces("muted", base.muted, text),
	...Object.entries(severity).flatMap(([name, value]) => onSurfaces(name, value, text)),
	{ pair: "added on its surface", colors: [added.text, added.surface], minimum: text },
	{ pair: "added on panel", colors: [added.text, base.panel], minimum: text },
	{ pair: "removed on its surface", colors: [removed.text, removed.surface], minimum: text },
	{ pair: "removed on panel", colors: [removed.text, base.panel], minimum: text },
	{ pair: "onAction on action", colors: [base.onAction, base.action], minimum: text },
	{ pair: "white on action", colors: ["#ffffff", base.action], minimum: text },
	...onSurfaces("focus ring", focus.ring, nonText),
	...onSurfaces("field edge", base.edge, nonText),
])("contrast: $pair reaches $minimum", ({ colors: [first, second], minimum }) => {
	expect(contrast(first, second)).toBeGreaterThanOrEqual(minimum);
});
