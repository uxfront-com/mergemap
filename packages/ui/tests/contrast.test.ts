import { expect, test } from "vitest";

import { tokens } from "../src/tokens";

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

const { base, focus, added, removed, severity, terrain } = tokens;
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
	{ pair: "text on the map", colors: [base.text, terrain.background], minimum: text },
	{ pair: "muted on the map", colors: [base.muted, terrain.background], minimum: text },
	{ pair: "focus ring on the map", colors: [focus.ring, terrain.background], minimum: nonText },
	{ pair: "point on the map", colors: [terrain.point, terrain.background], minimum: nonText },
	...(["edge", "edgeActive", "edgeAdded", "edgeRemoved", "edgeEvidence"] as const).map((name) => ({
		pair: `${name} on the map`,
		colors: [terrain[name], terrain.background] as [string, string],
		minimum: nonText,
	})),
	{
		pair: "selected label's edge on the map",
		colors: [terrain.borderActive, terrain.background],
		minimum: nonText,
	},
	...onSurfaces("focus ring", focus.ring, nonText),
	...onSurfaces("field edge", base.edge, nonText),
])("contrast: $pair reaches $minimum", ({ colors: [first, second], minimum }) => {
	expect(contrast(first, second)).toBeGreaterThanOrEqual(minimum);
});
