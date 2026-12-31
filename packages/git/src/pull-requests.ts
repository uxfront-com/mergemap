import { devNull } from "node:os";
import { parse } from "node:path";

import { findProgram, start, withoutGitVariables } from "./process";

/** How long a remote may take to list its pull requests. */
const REMOTE_LIMIT_MS = 15_000;

/** Where GitHub keeps the head of each pull request, open or closed. */
const HEADS = "refs/pull/*/head";
const headLine = /^([0-9a-f]+)\trefs\/pull\/(\d+)\/head$/;

const variables = {
	GIT_ALLOW_PROTOCOL: "https:ssh",
	// Nobody is asked for a password, a passphrase or a new host, in the terminal or in a window.
	GIT_TERMINAL_PROMPT: "0",
	GIT_ASKPASS: "",
	GCM_INTERACTIVE: "never",
	SSH_ASKPASS_REQUIRE: "never",
};

/**
 * The numbers of the pull requests whose head is a commit, lowest first, as the remote says. It
 * asks with the person's own Git settings and access, and outside every repository, so no setting
 * of a checkout plays a part. It fetches and writes nothing.
 *
 * @param address The remote's `https:` or `ssh:` address.
 * @returns Nothing when the remote couldn't be asked, for whatever reason.
 * @throws The signal's reason once it's aborted.
 */
export async function pullRequestsAt(
	address: string,
	commit: string,
	{ signal, timeLimit = REMOTE_LIMIT_MS }: { signal?: AbortSignal; timeLimit?: number } = {},
): Promise<Array<number> | undefined> {
	signal?.throwIfAborted();
	const program = await findProgram("git");
	if (program === undefined) {
		return undefined;
	}
	const chunks: Array<Buffer> = [];
	let status: number | null;
	try {
		({ status } = await start(
			program,
			["-c", `core.hooksPath=${devNull}`, "ls-remote", "--", address, HEADS],
			{ ...withoutGitVariables(), ...variables },
			"",
			(chunk) => chunks.push(chunk),
			// In a session of its own it has no terminal to ask in.
			{ cwd: parse(process.cwd()).root, isAlone: true, timeLimit, signal },
		));
	} catch {
		signal?.throwIfAborted();
		return undefined;
	}
	if (status !== 0) {
		return undefined;
	}
	return Buffer.concat(chunks)
		.toString()
		.split("\n")
		.flatMap((line) => {
			const [, head, number] = headLine.exec(line) ?? [];
			return head === commit ? [Number(number)] : [];
		})
		.sort((a, b) => a - b);
}
