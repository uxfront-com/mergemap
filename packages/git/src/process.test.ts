import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join, relative } from "node:path";

import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { checkVersion, TIME_LIMIT_MS } from "./process";
import { openRepository } from "./repository";
import {
	changesIn,
	clone,
	comparisonOf,
	createRepository,
	lines,
	repositoryIn,
	summary,
	temporaryFolder,
	useHome,
	write,
	writeProgram,
} from "./test-support";

beforeEach(() => {
	useHome();
});

afterEach(() => {
	vi.useRealTimers();
});

test("runs only the installed Git, and none from a relative PATH entry or node_modules/.bin", async () => {
	const repository = createRepository();
	const head = repository.commit({ "a.txt": "a\n" });
	const markers = temporaryFolder();
	const planted = join(repository.folder, "node_modules", ".bin");
	for (const folder of ["tools", "node_modules/.bin"]) {
		writeProgram(repository.folder, `${folder}/git`, `touch "${markers}/ran"`);
	}
	const relativeEntry = relative(process.cwd(), join(repository.folder, "tools"));
	vi.stubEnv("PATH", ["", relativeEntry, planted, `${planted}/`, process.env.PATH].join(":"));

	expect(await (await openRepository(repository.folder)).resolve(head)).toBe(head);
	expect(readdirSync(markers)).toEqual([]);
});

test("says that Git is missing when no folder on PATH has it", async () => {
	vi.stubEnv("PATH", temporaryFolder());

	await expect(openRepository(".")).rejects.toMatchObject({ code: "git-missing" });
});

test("says that a folder isn't a repository, or isn't there", async () => {
	const folder = temporaryFolder();

	for (const path of [folder, join(folder, "absent"), "-x"]) {
		await expect(openRepository(path)).rejects.toMatchObject({
			code: "not-a-repository",
			message: expect.stringContaining(path),
		});
	}
});

const check = (version: string, isPartialClone: boolean) => () =>
	checkVersion(`git version ${version}\n`, isPartialClone);

test("checks the version of Git, and asks more of it in a partial clone", () => {
	const tooOld = expect.objectContaining({ code: "git-too-old" });

	for (const version of ["2.34.0", "2.45.0", "2.54.0 (Apple Git-157)", "3.0.0", "10.1.0"]) {
		expect(check(version, false)).not.toThrow();
	}
	for (const version of ["2.45.0", "2.100.1", "3.0.0"]) {
		expect(check(version, true)).not.toThrow();
	}
	for (const version of ["2.33.8", "1.99.0", "unknown"]) {
		expect(check(version, false)).toThrow(tooOld);
	}
	expect(check("2.44.0", true)).toThrow(tooOld);
	expect(check("2.44.0", true)).toThrow("A partial clone needs Git 2.45 or later");
});

/** Puts a `git` first on PATH that says it is a version, and otherwise does what the script says. */
function pretendGit(version: string, script: string): void {
	const folder = temporaryFolder();
	writeProgram(
		folder,
		"git",
		`case "$*" in *" version") echo "git version ${version}";; ${script} esac`,
	);
	vi.stubEnv("PATH", `${folder}:${process.env.PATH}`);
}

test("refuses an old Git for a partial clone, and reads a full one with it", async () => {
	const source = createRepository();
	source.git("config", "uploadpack.allowFilter", "true");
	source.git("update-ref", "refs/heads/main", source.commit({ "a.txt": "a\n" }));
	const partial = clone(source, "--bare", "--filter=blob:none");
	const installed = process.env.PATH;
	pretendGit("2.44.0", `*) PATH="${installed}" exec git "$@";;`);

	await expect(openRepository(partial.folder)).rejects.toMatchObject({ code: "git-too-old" });
	await expect(openRepository(source.folder)).resolves.toBeDefined();
	pretendGit("2.33.0", "");
	await expect(openRepository(source.folder)).rejects.toMatchObject({ code: "git-too-old" });
});

/** Puts a `git` first on PATH that writes down its arguments and settings, then runs the real one. */
function recordCalls() {
	const folder = temporaryFolder();
	const log = temporaryFolder();
	// Calls run side by side, so each writes a file of its own, named by its process ID.
	writeProgram(
		folder,
		"git",
		`{ echo "$*"; env | grep ^GIT_; } > "${log}/$$"\nPATH="${process.env.PATH}" exec git "$@"`,
	);
	vi.stubEnv("PATH", `${folder}:${process.env.PATH}`);
	return {
		/** The calls since the last time, each with its arguments and then its settings. */
		take: () =>
			readdirSync(log).map((name) => {
				const call = readFileSync(join(log, name), "utf8");
				rmSync(join(log, name));
				return call;
			}),
	};
}

test("gives every call the rules that keep the repository's code from running", async () => {
	const repository = createRepository();
	const base = repository.commit({ "a.txt": "a\n" });
	const head = repository.commit({ "a.txt": "b\n" }, base);
	const calls = recordCalls();
	const opened = await openRepository(repository.folder);
	await opened.compare({ target: base, head });
	await opened.changes(comparisonOf(base, head));
	await opened.text((await opened.blobAt(head, "a.txt")) ?? "");
	await opened.refName(head);
	await opened.remotes();
	await opened.defaultBranch("origin");
	await opened.isPushed(head);

	const recorded = calls.take();
	const commands = [
		"version",
		"config",
		"rev-parse",
		"merge-base",
		"diff-tree",
		"cat-file",
		"ls-tree",
		"remote",
		"symbolic-ref",
		"for-each-ref",
	];
	for (const command of commands) {
		expect(recorded.some((call) => call.includes(` ${command}`))).toBe(true);
	}
	for (const call of recorded) {
		for (const setting of [
			"core.fsmonitor=false",
			"core.hooksPath=/dev/null",
			"core.precomposeunicode=false",
			"advice.graftFileDeprecated=false",
		]) {
			expect(call).toContain(`-c ${setting}`);
		}
		const [, ...settings] = call.trim().split("\n");
		expect(settings.sort()).toEqual([
			"GIT_ALLOW_PROTOCOL=none",
			"GIT_GRAFT_FILE=/dev/null",
			"GIT_LITERAL_PATHSPECS=1",
			"GIT_NO_LAZY_FETCH=1",
			"GIT_NO_REPLACE_OBJECTS=1",
			"GIT_OPTIONAL_LOCKS=0",
			"GIT_TERMINAL_PROMPT=0",
		]);
	}
	// Each of these is some Git version's default, or a second guard, so no result shows its absence.
	const listing = recorded.find((call) => call.includes(" diff-tree "));
	for (const flag of ["--no-renames", "--no-relative", "--no-ext-diff", "--no-textconv"]) {
		expect(listing).toContain(flag);
	}
});

test("refuses a value that isn't a revision or an object ID before Git sees it", async () => {
	const calls = recordCalls();
	const opened = await openRepository(createRepository().folder);
	calls.take();

	for (const revision of ["", "--all", "a\0b"]) {
		await expect(opened.resolve(revision)).rejects.toMatchObject({ code: "unknown-revision" });
	}
	expect(await opened.text("HEAD:a.txt")).toBeUndefined();
	expect(calls.take()).toEqual([]);
	await expect(opened.resolve("absent")).rejects.toMatchObject({ code: "unknown-revision" });
	expect(calls.take()).toEqual([expect.stringContaining("--end-of-options absent^{commit}")]);
});

test("keeps reading the same folder when the process moves to another", async () => {
	const repository = createRepository();
	const head = repository.commit({ "a.txt": "a\n" });
	const start = process.cwd();
	try {
		process.chdir(repository.folder);
		const opened = await openRepository(".");
		process.chdir(temporaryFolder());
		expect(await opened.resolve(head)).toBe(head);
	} finally {
		process.chdir(start);
	}
});

test("says that Git could not be started, in the package's own error", async () => {
	const source = createRepository();
	const opened = await openRepository(source.folder);
	const failure = {
		name: "GitError",
		code: "failed",
		message: expect.stringMatching(/^Git could not be started: \S/),
	};

	// More than a system passes to a program, which Node throws and doesn't emit.
	await expect(opened.resolve("x".repeat(10_000_000))).rejects.toMatchObject(failure);
	const folder = temporaryFolder();
	const git = writeProgram(folder, "git", `PATH="${process.env.PATH}" exec git "$@"`);
	vi.stubEnv("PATH", folder);
	const repository = await openRepository(source.folder);
	rmSync(git);
	await expect(repository.resolve("main")).rejects.toMatchObject(failure);
});

test("stops a call that gives no answer", async () => {
	pretendGit("2.54.0", "*cat-file*) exec sleep 600;;");
	const repository = await openRepository(temporaryFolder());
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

	const text = expect(repository.text("a".repeat(40))).rejects.toMatchObject({ code: "timed-out" });
	vi.advanceTimersByTime(TIME_LIMIT_MS);
	await text;
});

test("fails when a blob is gone by the time its content is read", async () => {
	const source = createRepository();
	const blob = source.blob("a\n");
	pretendGit(
		"2.54.0",
		`*"cat-file --batch") echo "${blob} missing";; *) PATH="${process.env.PATH}" exec git "$@";;`,
	);
	const opened = await openRepository(source.folder);

	await expect(opened.text(blob)).rejects.toMatchObject({
		code: "failed",
		message: `git cat-file gave no blob: ${blob} missing`,
	});
});

test("reads the folder it was given, whatever GIT_ variables the caller has", async () => {
	const repository = createRepository();
	const head = repository.commit({ "a.txt": "a\n" });
	const other = createRepository();
	vi.stubEnv("GIT_DIR", join(other.folder, ".git"));
	vi.stubEnv("GIT_OBJECT_DIRECTORY", join(other.folder, ".git", "objects"));

	expect(await (await openRepository(repository.folder)).resolve(head)).toBe(head);
});

test("gives an object ID's own content and history, past refs/replace and a graft", async () => {
	const repository = createRepository();
	const root = repository.commit({ "a.txt": "a\n" });
	const target = repository.commit({ "a.txt": "b\n" }, root);
	const head = repository.commit({ "a.txt": "c\n" }, root);
	const blob = repository.blob("a\n");
	repository.git("replace", blob, repository.blob("something else\n"));
	write(repository.folder, ".git/info/grafts", `${head}\n`);
	const opened = await openRepository(repository.folder);

	expect(await opened.text(blob)).toBe("a\n");
	expect(await opened.compare({ target, head })).toMatchObject({ revisions: { base: root } });
});

/** The program a trap runs: it leaves a marker with the trap's name, then does its job. */
const trap = (folder: string, markers: string, name: string, script = ""): string =>
	writeProgram(folder, `${name}.sh`, `touch "${markers}/${name}"\n${script}`);

/** A checkout where each setting that runs a program, and each script, leaves a marker. */
function trappedCheckout() {
	const markers = temporaryFolder();
	const programs = temporaryFolder();
	const source = createRepository();
	const base = source.commit({
		".gitattributes": "*.txt diff=trap filter=trap\n",
		"a.txt": lines("a", 5),
		"package.json": "{}\n",
	});
	const head = source.commit(
		{
			".gitattributes": "*.txt diff=trap filter=trap\n",
			"b.txt": `${lines("a", 5)}more\n`,
			"package.json": JSON.stringify({
				scripts: { preinstall: `touch "${markers}/script"`, test: `touch "${markers}/script"` },
			}),
		},
		base,
	);
	source.git("update-ref", "refs/heads/main", head);
	const checkout = clone(source);
	const set = (key: string, value: string) => checkout.git("config", key, value);
	set("core.fsmonitor", trap(programs, markers, "fsmonitor"));
	set("diff.external", trap(programs, markers, "external"));
	set("diff.trap.textconv", trap(programs, markers, "textconv", 'cat "$1"'));
	set("filter.trap.clean", trap(programs, markers, "clean", "cat"));
	set("filter.trap.smudge", trap(programs, markers, "smudge", "cat"));
	set("core.sshCommand", trap(programs, markers, "ssh"));
	set("core.pager", trap(programs, markers, "pager", "cat"));
	for (const hook of [
		"post-checkout",
		"post-index-change",
		"reference-transaction",
		"pre-commit",
	]) {
		writeProgram(checkout.folder, `.git/hooks/${hook}`, `touch "${markers}/hook"`);
	}
	return { checkout, markers, base, head };
}

test("runs nothing from the repository", async () => {
	const { checkout, markers, base, head } = trappedCheckout();
	const repository = await openRepository(checkout.folder);

	expect(await repository.resolve("HEAD")).toBe(head);
	await repository.compare({ target: "HEAD~1", head: "HEAD" });
	const changes = await repository.changes(comparisonOf(base, head));
	expect(summary(changes)).toEqual(["modified package.json", "renamed a.txt > b.txt"]);
	const blob = await repository.blobAt(head, "b.txt");
	expect(await repository.text(blob ?? "")).toBe(`${lines("a", 5)}more\n`);
	expect(readdirSync(markers)).toEqual([]);

	// The control: ordinary commands set the same traps off, so an empty folder means something.
	write(checkout.folder, "b.txt", "edited\n");
	checkout.git("status");
	checkout.git("diff");
	checkout.git("diff", "--no-ext-diff");
	checkout.git("checkout", "--", "b.txt");
	checkout.git("checkout", "--quiet", "-b", "other");
	expect(readdirSync(markers).sort()).toEqual(
		expect.arrayContaining(["clean", "external", "fsmonitor", "hook", "smudge", "textconv"]),
	);
});

test("opens a repository from a folder inside it, and a bare one", async () => {
	const source = createRepository();
	const base = source.commit({ "a.txt": "a\n" });
	const head = source.commit({ "deep/b.txt": "b\n" }, base);
	source.git("update-ref", "refs/heads/main", head);
	const checkout = clone(source);
	const expected = ["added deep/b.txt", "removed a.txt"];

	expect(existsSync(join(checkout.folder, "deep"))).toBe(true);
	expect(summary(await changesIn(join(checkout.folder, "deep"), base, head))).toEqual(expected);
	const bare = clone(source, "--bare");
	expect(summary(await changesIn(repositoryIn(bare.folder).folder, base, head))).toEqual(expected);
});
