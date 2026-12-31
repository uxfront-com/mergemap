/** What the page reports once it shows. The names are the app's own. */
export type Milestone = "map" | "patch";

const names: Record<Milestone, string> = { map: "Usable map", patch: "First patch" };

const MS_PER_SECOND = 1000;
/** The shortest time that is told exactly, since a tenth is all that shows. */
const SHORTEST_MS = 100;
const inSeconds = (ms: number): string =>
	ms < SHORTEST_MS ? "less than 0.1 s" : `${(ms / MS_PER_SECOND).toFixed(1)} s`;

/** The moment a number of seconds after `now`, as a person reads it. */
export const untilWhen = (now: number, seconds: number): string =>
	new Date(now + seconds * MS_PER_SECOND).toLocaleString("en", {
		dateStyle: "long",
		timeStyle: "short",
	});

/**
 * Times one run, from the moment it's called. What the page reports leaves out the wait between
 * the link and its first use, which is the reviewer's and not the command's.
 */
export function startTimes(say: (line: string) => void, now = () => performance.now()) {
	const start = now();
	let linked: number | undefined;
	let waited = 0;
	const awaited = new Set<Milestone>(["map", "patch"]);
	return {
		/** The time so far, in words. */
		elapsed: (): string => inSeconds(now() - start),
		/** The link is there to open. From now on, its times are awaited. */
		link(): void {
			linked = now();
		},
		/** The link was used. */
		opened(): void {
			waited = now() - (linked ?? now());
		},
		/** The page shows something for the first time. Later reports of it don't count. */
		reached(milestone: Milestone): void {
			if (awaited.delete(milestone)) {
				say(`${names[milestone]}: ${inSeconds(now() - start - waited)}`);
			}
		},
		/** Names what the page never reported. */
		end(): void {
			for (const milestone of awaited) {
				say(`${names[milestone]}: not reached.`);
			}
		},
	};
}
export type Times = ReturnType<typeof startTimes>;
