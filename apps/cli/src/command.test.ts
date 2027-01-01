import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";

import { GitError } from "@mergemap/git";
import { temporaryFolder, writeProgram } from "@mergemap/git/test-support";
import type { DraftFile } from "@mergemap/snapshot";
import { expect, test, vi } from "vitest";

import { contentReader } from "./analysis";
import { policyFor, readAppFiles } from "./app-files";
import { findOpener, openBrowser } from "./browser";
import { dataFolder } from "./data-folder";
import { CommandError, messageOf } from "./error";
import { isOwn, isPrefetch, isSecret, newSecret } from "./guard";
import { readCommand, readOptions } from "./options";
import { askNumber, askText, askYesNo, complain, printable, say } from "./terminal";
import { startTimes } from "./times";

test("C1: reads the arguments, and says how to use the ones it takes", () => {
	const none = {
		target: undefined,
		head: "HEAD",
		base: undefined,
		open: true,
		clearCache: false,
		indexes: [],
	};
	expect(readOptions([])).toEqual(none);
	const given = ["--target", "main", "--head=topic", "--base", "abc", "--no-open", "--clear-cache"];
	expect(readOptions(given)).toEqual({
		target: "main",
		head: "topic",
		base: "abc",
		open: false,
		clearCache: true,
		indexes: [],
	});
	const { indexes } = readOptions(["--index", "base.scip", "--index=head.scip"]);
	expect(indexes).toEqual(["base.scip", "head.scip"]);
	for (const wrong of [["--targt", "main"], ["main"], ["--target"], ["--no-open=1"], ["--index"]]) {
		expect(() => readOptions(wrong)).toThrow(CommandError);
		expect(() => readOptions(wrong)).toThrow("Usage: mergemap");
	}
});

test("C1: reads the two account commands, and leaves every other line to a review", () => {
	expect(readCommand([])).toEqual({ name: "review", options: readOptions([]) });
	expect(readCommand(["sign-in"])).toEqual({ name: "sign-in", open: true });
	expect(readCommand(["sign-in", "--no-open"])).toEqual({ name: "sign-in", open: false });
	expect(readCommand(["sign-out"])).toEqual({ name: "sign-out", discardUnsent: false });
	const discarding = ["sign-out", "--discard-unsent"];
	expect(readCommand(discarding)).toEqual({ name: "sign-out", discardUnsent: true });
	for (const wrong of [
		["sign-in", "--discard-unsent"],
		["sign-in", "ada"],
		["sign-out", "--no-open"],
		["--no-open", "sign-in"],
		["signin"],
	]) {
		expect(() => readCommand(wrong)).toThrow("mergemap sign-out [--discard-unsent]");
	}
});

test("reads the pull request and the policy to share under, and refuses what is neither", () => {
	expect(readOptions(["--pull", "12", "--policy", "metadata-only"])).toMatchObject({
		pull: 12,
		policy: "metadata-only",
	});
	expect(readOptions(["--pull=#7"]).pull).toBe(7);
	for (const wrong of ["", "0", "-1", "1.5", "1e3", "twelve", "9".repeat(10)]) {
		expect(() => readOptions([`--pull=${wrong}`]), wrong).toThrow("the number of a pull request");
	}
	for (const wrong of ["", "everything", "toString", "Metadata-only"]) {
		expect(() => readOptions([`--policy=${wrong}`]), wrong).toThrow(
			"metadata-only, structured-evidence, selective-source, full-analysis",
		);
	}
});

const folderFor = (env: NodeJS.ProcessEnv, platform: NodeJS.Platform) =>
	dataFolder(env, platform, "/home/me");

test("C14: keeps its data in the system's own place, unless MERGEMAP_HOME names one", () => {
	expect(folderFor({}, "darwin")).toBe("/home/me/Library/Application Support/Mergemap");
	expect(folderFor({ XDG_DATA_HOME: "/data" }, "darwin")).toContain("Library");
	expect(folderFor({}, "linux")).toBe("/home/me/.local/share/mergemap");
	expect(folderFor({ XDG_DATA_HOME: "/data" }, "linux")).toBe("/data/mergemap");
	expect(folderFor({ XDG_DATA_HOME: "data" }, "linux")).toBe("/home/me/.local/share/mergemap");
	expect(folderFor({ MERGEMAP_HOME: "/own", XDG_DATA_HOME: "/data" }, "linux")).toBe("/own");
	expect(folderFor({ MERGEMAP_HOME: "/own" }, "darwin")).toBe("/own");
});

test("C9: only this server's own page may write, and nobody calls it by another name", () => {
	const own = "127.0.0.1:4321";
	const request = { method: "GET", host: own, origin: undefined };
	expect(isOwn(request, own)).toBe(true);
	expect(isOwn({ ...request, origin: `http://${own}` }, own)).toBe(true);
	expect(isOwn({ method: "POST", host: own, origin: `http://${own}` }, own)).toBe(true);
	for (const host of [undefined, "", "localhost:4321", "127.0.0.1", "127.0.0.1:1", `${own}.test`]) {
		expect(isOwn({ ...request, host }, own), host).toBe(false);
	}
	for (const origin of ["null", "", `https://${own}`, "http://127.0.0.1:1", `http://${own}/`]) {
		expect(isOwn({ ...request, origin }, own), origin).toBe(false);
	}
	for (const method of ["POST", "PUT", "DELETE", "PATCH", "X"]) {
		expect(isOwn({ ...request, method }, own), method).toBe(false);
	}
});

const isMarked = (name: string, value: string) =>
	isPrefetch((asked) => (asked === name ? value : undefined));

test("C8: a secret is long, new each time and matches only itself", () => {
	const secret = newSecret();
	expect(Buffer.from(secret, "base64url")).toHaveLength(32);
	expect(newSecret()).not.toBe(secret);
	expect(isSecret(secret, secret)).toBe(true);
	for (const wrong of [undefined, "", secret.slice(1), `${secret} `, newSecret()]) {
		expect(isSecret(secret, wrong)).toBe(false);
	}
	expect(isMarked("sec-purpose", "prefetch;prerender")).toBe(true);
	expect(isMarked("purpose", "prefetch")).toBe(true);
	expect(isMarked("accept", "prefetch")).toBe(false);
});

test("C15: the policy names each inline script by its hash, and no other source of scripts", () => {
	const page = `<script type="importmap">{}</script><script type="module" src="/a.js" crossorigin></script><script>go()</script>`;
	const [, scripts = ""] = policyFor(page).split("; ");
	// Each hash is `printf '%s' <code> | openssl dgst -sha256 -binary | base64`.
	expect(scripts).toBe(
		"script-src 'self' 'sha256-RBNvo1WzZ4oRRq0W9+hknpT7T8If536DEMBg9hyq/4o=' 'sha256-5KYv+PUboo5h+0+YAtGRPbwv5d/QxzHslP4YGnUaxRw='",
	);
	expect(policyFor("")).not.toContain("unsafe");
});

test("C10: the app's files are a list, with no page in it", () => {
	const folder = temporaryFolder();
	mkdirSync(join(folder, "_nuxt/deep"), { recursive: true });
	for (const name of ["index.html", "404.html", "_nuxt/a.js", "_nuxt/deep/b.css"]) {
		writeFileSync(join(folder, name), name);
	}
	const { page, paths } = readAppFiles(folder);
	expect(page).toBe("index.html");
	expect([...paths.keys()].sort()).toEqual(["/_nuxt/a.js", "/_nuxt/deep/b.css"]);
	expect(paths.get("/_nuxt/a.js")).toBe(join(folder, "_nuxt/a.js"));
});

test("C6: xdg-open is never a project's own, and macOS has its own program", async () => {
	const folder = temporaryFolder();
	writeProgram(folder, "node_modules/.bin/xdg-open", "");
	vi.stubEnv("PATH", join(folder, "node_modules/.bin"));
	expect(await findOpener("linux")).toBeUndefined();
	const installed = writeProgram(folder, "bin/xdg-open", "");
	vi.stubEnv("PATH", [join(folder, "node_modules/.bin"), join(folder, "bin")].join(":"));
	expect(await findOpener("linux")).toBe(installed);
	expect(await findOpener("darwin")).toBe("/usr/bin/open");
	vi.unstubAllEnvs();
});

test("C17: each time prints once, without the wait for the link", () => {
	const lines: Array<string> = [];
	let clock = 1000;
	const times = startTimes(
		(line) => lines.push(line),
		() => clock,
	);
	clock += 2000;
	expect(times.elapsed()).toBe("2.0 s");
	times.link();
	clock += 60_000;
	times.opened();
	clock += 500;
	times.reached("map");
	clock += 500;
	times.reached("map");
	times.end();
	expect(lines).toEqual(["Usable map: 2.5 s", "First patch: not reached."]);
});

test("C17: a time too short for a tenth of a second says so, and is never 0", () => {
	let clock = 1000;
	const times = startTimes(
		() => {},
		() => clock,
	);
	expect(times.elapsed()).toBe("less than 0.1 s");
	clock += 40;
	expect(times.elapsed()).toBe("less than 0.1 s");
	clock += 59;
	expect(times.elapsed()).toBe("less than 0.1 s");
	clock += 1;
	expect(times.elapsed()).toBe("0.1 s");
});

const fileOf = (blob: string, patch?: DraftFile["patch"]): DraftFile => ({
	fileId: `file_${blob}`,
	side: "new",
	path: blob,
	blob,
	changed: patch !== undefined,
	...(patch && { patch }),
});

test("C1: a browser that can't start doesn't end the command", async () => {
	const absent = join(temporaryFolder(), "absent");
	await openBrowser("http://127.0.0.1:1/", async () => absent);
	await openBrowser("http://127.0.0.1:1/", async () => undefined);
	// The error comes later, and Vitest fails on one that nothing takes.
	await new Promise((resolve) => {
		setTimeout(resolve, 50);
	});
});

test("C14: only a yes is a yes, and Ctrl+C or the end of the input ends the question", async () => {
	const never = new AbortController().signal;
	vi.spyOn(process.stdout, "write").mockReturnValue(true);
	const input = vi.spyOn(process, "stdin", "get");
	const answerTo = (typed: string, signal = never) => {
		const stdin = new PassThrough();
		input.mockReturnValue(stdin as never);
		const answer = askYesNo("Sign out?", signal);
		stdin.end(typed);
		return answer;
	};
	try {
		for (const typed of ["y\n", "YES\n", " yes \n", "y"]) {
			expect(await answerTo(typed), typed).toBe(true);
		}
		for (const typed of ["\n", "n\n", "yesterday\n", "no\nyes\n", ""]) {
			expect(await answerTo(typed), typed).toBe(false);
		}
		input.mockReturnValue(new PassThrough() as never);
		const controller = new AbortController();
		const waiting = askYesNo("Sign out?", controller.signal);
		controller.abort();
		await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
	} finally {
		vi.restoreAllMocks();
	}
});

test("a number and a line are asked for one after the other, also past the end of the input", async () => {
	const { signal } = new AbortController();
	const out = vi.spyOn(process.stdout, "write").mockReturnValue(true);
	const stdin = new PassThrough();
	vi.spyOn(process, "stdin", "get").mockReturnValue(stdin as never);
	try {
		const number = askNumber("Which? ", 3, signal);
		for (const typed of ["0\n", "4\n", "two\n", "\n", " 3 \n"]) {
			stdin.write(typed);
			// A person types one line for each question.
			await new Promise((resolve) => {
				setTimeout(resolve, 5);
			});
		}
		expect(await number).toBe(3);
		expect(out.mock.calls.map(([text]) => text)).toEqual([
			"Which? ",
			...Array<string>(4).fill("Type a number from 1 to 3: "),
		]);
		const text = askText("Name? ", signal);
		stdin.write("  Order Desk \n");
		expect(await text).toBe("Order Desk");
		const last = askNumber("Which? ", 3, signal);
		stdin.end();
		expect(await last).toBeUndefined();
		expect(await askText("Name? ", signal)).toBeUndefined();
		expect(await askYesNo("Share?", signal)).toBe(false);
	} finally {
		vi.restoreAllMocks();
	}
});

test("C18: nothing that is printed can control the terminal", () => {
	const out = vi.spyOn(process.stdout, "write").mockReturnValue(true);
	const err = vi.spyOn(process.stderr, "write").mockReturnValue(true);
	say("a\u001B[2J");
	complain(new GitError("failed", "b\u001B[2J"));
	const printed = [out.mock.calls, err.mock.calls];
	vi.restoreAllMocks();
	expect(printed).toEqual([[["a�[2J\n"]], [["b�[2J\n"]]]);
});

test("C2: a file with no text answers why, and every text is read a batch at a time", async () => {
	const files = [
		fileOf("text", "binary"),
		fileOf("logo", "binary"),
		fileOf("huge", "truncated"),
		fileOf("module", "inaccessible"),
		fileOf("gone", "complete"),
		fileOf("asset"),
		...Array.from({ length: 500 }, (_, index) => fileOf(`text ${index}`)),
	];
	const asked: Array<number> = [];
	const read = contentReader(
		{
			async texts(blobs, receive) {
				asked.push(blobs.length);
				for (const blob of blobs) {
					receive(blob, blob.startsWith("text") ? `the ${blob}` : undefined);
				}
			},
		},
		files,
	);
	const contents = [];
	for (const file of files) {
		contents.push(await read(file));
	}

	expect(contents.slice(0, 7)).toEqual([
		{ content: "text", text: "the text" },
		{ content: "binary" },
		{ content: "truncated" },
		{ content: "inaccessible" },
		{ content: "inaccessible" },
		{ content: "inaccessible" },
		{ content: "text", text: "the text 0" },
	]);
	await expect(contentReader({ texts: async () => {} }, files)({ blob: "logo" })).rejects.toThrow(
		"in another order",
	);
	expect(contents.at(-1)).toEqual({ content: "text", text: "the text 499" });
	expect(asked).toEqual([200, 200, 106]);
});

test("C18: an error's own sentence shows when it's written for a person, and one sentence otherwise", () => {
	expect(messageOf(new GitError("git-missing", "Git isn't installed."))).toBe(
		"Git isn't installed.",
	);
	for (const other of [new TypeError("x is not a function"), "text", undefined]) {
		expect(messageOf(other)).toMatch(/^Something went wrong in Mergemap\. .*MERGEMAP_DEBUG=1/);
	}
	expect(printable("a\u001B]0;title\u0007b\r\nc\u009B31m")).toBe("a�]0;title�b�\nc�31m");
});
