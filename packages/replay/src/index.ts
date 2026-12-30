import { fixtureProvider } from "./provider";
import type { FixtureProvider } from "./provider";

export { fixtureProvider };
export type { FixtureProvider };

/** The recorded reviews `openFixture` serves, by their folders under `fixtures/`. */
export const fixtureNames = ["pr-482", "scale/anchors", "scale/patterns"] as const;

export type FixtureName = (typeof fixtureNames)[number];

// Each import is its own chunk, so a client loads only the fixture it opens.
const recorded: Record<FixtureName, () => Promise<{ files: Record<string, string> }>> = {
	"pr-482": () => import("./recorded/pr-482"),
	"scale/anchors": () => import("./recorded/anchors"),
	"scale/patterns": () => import("./recorded/patterns"),
};

/**
 * Opens a recorded review, with no network. Each call gives a new provider, so one client's marks
 * never reach another's.
 *
 * @example
 * const fixture = await openFixture("pr-482");
 * const inventory = await compareRevisions(fixture.review.manifest.comparison, fixture);
 */
export async function openFixture(name: FixtureName): Promise<FixtureProvider> {
	// The name may come from an address, which no type checks.
	if (!Object.hasOwn(recorded, name)) {
		throw new Error(`There is no fixture ${name}. The fixtures are ${fixtureNames.join(", ")}.`);
	}
	const { files } = await recorded[name]();
	return fixtureProvider(
		Object.fromEntries(
			Object.entries(files).map(([path, text]) => [path.replace(/^\.\//, ""), text]),
		),
	);
}
