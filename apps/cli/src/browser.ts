import { spawn } from "node:child_process";

import { findProgram } from "@mergemap/git";

/** The system's program that opens an address, or nothing when there is none. */
export const findOpener = async (platform = process.platform): Promise<string | undefined> =>
	platform === "darwin" ? "/usr/bin/open" : findProgram("xdg-open");

/** Opens an address in the browser. When it can't, the printed link is enough, so it says nothing. */
export async function openBrowser(address: string, find = findOpener): Promise<void> {
	const program = await find();
	if (program === undefined) {
		return;
	}
	const child = spawn(program, [address], { detached: true, stdio: "ignore" });
	child.on("error", () => {});
	child.unref();
}
