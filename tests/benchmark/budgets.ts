/** The most each number of the route may be. One left out is reported and has no budget. */
export interface RouteBudgets {
	/** In ms. */
	p95FrameTime: number;
	stalls?: number;
	/** In MB. */
	peakMemory?: number;
	idleDraws: number;
}

/** A frame longer than this is a stall, in ms: the length browsers use for a long task. */
export const STALL_LENGTH = 50;
/** How long the map is watched after the route, with no input, in ms. */
export const IDLE_WAIT = 2000;

/** The route's budgets, by the Playwright project that plays it. */
export const routeBudgets = {
	/** 60 fps. */
	desktop: { p95FrameTime: 16.7, idleDraws: 0 },
	/** 30 fps. */
	constrained: { p95FrameTime: 33.3, idleDraws: 0 },
	// CI's budgets come from ten runs in a row on its own runner, as AGENTS.md says.
	ci: { p95FrameTime: 28, stalls: 3, peakMemory: 32, idleDraws: 0 },
} satisfies Record<string, RouteBudgets>;

/** The heavy cases' budgets on CI, in ms. */
export const heavyBudgets = {
	layout: 3300,
	anchors: 92_000,
	diff: 1500,
	tree: 82,
	plan: 100,
};
