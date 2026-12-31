import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

/** The review app as the command serves it. */
export interface AppFiles {
	/** The page every address of the app starts from. */
	page: string;
	/** Where each other file is on the disk, by the path a request asks for. */
	paths: ReadonlyMap<string, string>;
	/** The `Content-Security-Policy` that lets this page work and nothing else. */
	policy: string;
}

const inlineScript = /<script(?![^>]*\ssrc=)[^>]*>(?<code>[\s\S]*?)<\/script>/g;

/** The policy for a page: its own files, its own server, and the scripts written in it. */
export function policyFor(page: string): string {
	const hashes = [...page.matchAll(inlineScript)].map(
		({ groups }) =>
			`'sha256-${createHash("sha256")
				.update(groups?.code ?? "")
				.digest("base64")}'`,
	);
	return [
		"default-src 'none'",
		["script-src 'self'", ...hashes].join(" "),
		"style-src 'self'",
		"font-src 'self'",
		"connect-src 'self'",
		"worker-src 'self'",
		"img-src 'self' data:",
		"base-uri 'none'",
		"form-action 'none'",
		"frame-ancestors 'none'",
	].join("; ");
}

/**
 * Lists the built app once. Requests are answered from the list, so none of their paths reaches the
 * disk. Its pages aren't in the list, since the app has one page for every address.
 */
export function readAppFiles(folder: string): AppFiles {
	const page = readFileSync(join(folder, "index.html"), "utf8");
	const paths = readdirSync(folder, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile() && !entry.name.endsWith(".html"))
		.map((entry) => join(entry.parentPath, entry.name))
		.map((path) => [`/${relative(folder, path).split(sep).join("/")}`, path] as const);
	return { page, paths: new Map(paths), policy: policyFor(page) };
}
