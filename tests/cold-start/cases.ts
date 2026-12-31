/** A real pull request, pinned by the commits it compares. */
export interface Case {
	/** The repository on GitHub, as `owner/name`. */
	repository: string;
	pull: number;
	/** The branch it goes into. */
	target: string;
	base: string;
	head: string;
}

/** The pull requests that the cold start is measured on. The first is the default. */
export const cases = {
	excalidraw: {
		repository: "excalidraw/excalidraw",
		pull: 6048,
		target: "master",
		base: "0982da38fe0a3167ddb950d65751b3465fef8dba",
		head: "9f4aafc4bd732a193192baf9d789eba7ec4548f5",
	},
	hono: {
		repository: "honojs/hono",
		pull: 905,
		target: "main",
		base: "93da44042c04c334aa208b93316c86f68ba2e883",
		head: "433ed530fcb010d90e52f0db132f6059694ce7be",
	},
	vite: {
		repository: "vitejs/vite",
		pull: 21_189,
		target: "main",
		base: "ab0c3b26533ebe48c9db3f7238938cec665f64ef",
		head: "35b3cae772419409872e1afd8d51a303e3504d2d",
	},
} satisfies Record<string, Case>;

/** What a command measures, from its settings. */
export interface Settings {
	/** The service's origin. */
	service: string;
	/** The case's name, which its results are saved under. */
	name: string;
	pinned: Case;
	runs: number;
	/** Whether one more run is recorded as a video, outside the numbers. */
	isRecording: boolean;
}

function positive(name: string, given: string): number {
	const number = Number(given);
	if (!Number.isSafeInteger(number) || number < 1) {
		throw new Error(`${name} takes a whole number from 1, and got "${given}".`);
	}
	return number;
}

/**
 * Reads the settings of a command. An empty one counts as not set.
 *
 * @throws Error when one is missing or wrong, with a sentence that names it.
 */
export function readSettings(env: NodeJS.ProcessEnv): Settings {
	if (!env.MERGEMAP_SERVICE) {
		throw new Error("Set MERGEMAP_SERVICE to the address of the service that the runs share with.");
	}
	if (!URL.canParse(env.MERGEMAP_SERVICE)) {
		throw new Error(`MERGEMAP_SERVICE takes an address, and got "${env.MERGEMAP_SERVICE}".`);
	}
	const name = env.MERGEMAP_COLD_CASE || "excalidraw";
	const pinned = new Map<string, Case>(Object.entries(cases)).get(name);
	if (pinned === undefined) {
		const names = Object.keys(cases).join(", ");
		throw new Error(`MERGEMAP_COLD_CASE takes one of ${names}, and got "${name}".`);
	}
	const { MERGEMAP_COLD_REPOSITORY: repository, MERGEMAP_COLD_PULL: pull } = env;
	if (!repository !== !pull) {
		throw new Error("Set MERGEMAP_COLD_REPOSITORY and MERGEMAP_COLD_PULL together, or neither.");
	}
	if (repository && !/^[\w.-]+\/[\w.-]+$/.test(repository)) {
		throw new Error(`MERGEMAP_COLD_REPOSITORY takes owner/name, and got "${repository}".`);
	}
	return {
		service: new URL(env.MERGEMAP_SERVICE).origin,
		name,
		pinned: {
			...pinned,
			...(repository && pull && { repository, pull: positive("MERGEMAP_COLD_PULL", pull) }),
		},
		runs: positive("MERGEMAP_COLD_RUNS", env.MERGEMAP_COLD_RUNS || "20"),
		isRecording: env.MERGEMAP_COLD_RECORD === "1",
	};
}
