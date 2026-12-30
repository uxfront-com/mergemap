import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

/** Where the command keeps its data: `MERGEMAP_HOME`, or the system's own place for it. */
export function dataFolder(
	env: NodeJS.ProcessEnv = process.env,
	platform: NodeJS.Platform = process.platform,
	home = homedir(),
): string {
	if (env.MERGEMAP_HOME) {
		return resolve(env.MERGEMAP_HOME);
	}
	if (platform === "darwin") {
		return join(home, "Library/Application Support/Mergemap");
	}
	const { XDG_DATA_HOME: data = "" } = env;
	// The specification says to pass over a path that isn't absolute.
	return join(isAbsolute(data) ? data : join(home, ".local/share"), "mergemap");
}
