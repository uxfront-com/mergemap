import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** 128 bits, which no two inputs share by chance. */
const ID_DIGITS = 32;

const digest = (text: string): string =>
	createHash("sha256").update(text).digest("hex").slice(0, ID_DIGITS);

/** The port each scheme uses when an address names none. */
const defaultPorts = new Map([
	["ssh:", "22"],
	["git:", "9418"],
	["http:", "80"],
	["https:", "443"],
]);

/** `git@host:path`, the way SSH writes an address. A slash before the colon makes it a path. */
const sshAddress = /^(?:[^/@]*@)?(?<host>[^/:]+):(?<path>.*)$/;

const trimPath = (path: string): string =>
	path
		.replace(/\/+$/, "")
		.replace(/\.git$/, "")
		.replace(/\/+$/, "");

function hosted(host: string, path: string): string {
	const name = host.toLowerCase();
	const trimmed = trimPath(path).replace(/^\/+/, "");
	return `${name}/${name === "github.com" ? trimmed.toLowerCase() : trimmed}`;
}

/**
 * What every way to write one remote's address has in common: `host/path`, with no scheme, user,
 * password, default port or `.git`. For a folder it's the whole path.
 *
 * @param from The folder a relative path starts at.
 */
export function remoteKey(address: string, from: string): string {
	if (address.includes("://") && URL.canParse(address)) {
		const url = new URL(address);
		if (url.protocol === "file:") {
			return trimPath(fileURLToPath(new URL(`file://${url.pathname}`)));
		}
		const isDefault = url.port === "" || url.port === defaultPorts.get(url.protocol);
		return hosted(isDefault ? url.hostname : url.host, url.pathname);
	}
	const { host, path } = sshAddress.exec(address)?.groups ?? {};
	return host !== undefined && path !== undefined
		? hosted(host, path)
		: trimPath(resolve(from, address));
}

/** A repository on GitHub, as a remote's address names it. */
export interface GitHubRepository {
	/** Its owner and name, like `acme/widgets`. */
	name: string;
	/** Where to ask it for its refs, the way the remote does, over SSH or HTTPS. */
	address: string;
}

const gitHubName = /^\/*([\w.-]+\/[\w.-]+)$/;

/** The repository on github.com that an address names, or nothing for any other address. */
export function gitHubRepositoryOf(address: string): GitHubRepository | undefined {
	const url = address.includes("://") ? URL.parse(address) : null;
	const path = url?.pathname ?? sshAddress.exec(address)?.groups?.path ?? "";
	const [, name] = gitHubName.exec(trimPath(path)) ?? [];
	if (name === undefined || !remoteKey(address, "/").startsWith("github.com/")) {
		return undefined;
	}
	const isWeb = url !== null && /^https?:$/.test(url.protocol);
	return {
		name,
		// Made anew, so no password in the remote's address goes along.
		address: isWeb ? `https://github.com/${name}` : `ssh://git@github.com/${name}.git`,
	};
}

/**
 * The repository's ID, the same in every clone of one remote. With no remote it's this
 * repository's own, the same in each of its worktrees.
 *
 * @param commonFolder The real path of its common Git folder.
 */
export const repositoryIdOf = (address: string | undefined, commonFolder: string): string =>
	address === undefined
		? `local_${digest(commonFolder)}`
		: `repo_${digest(remoteKey(address, dirname(commonFolder)))}`;

/**
 * The review's ID, which stays the same as its branches move.
 *
 * @param target The target's full ref name, or its commit ID when it has none. `head` is the same.
 */
export const reviewIdOf = (repositoryId: string, target: string, head: string): string =>
	`rev_${digest(JSON.stringify([repositoryId, target, head]))}`;
