import { execFileSync } from "node:child_process";
import { cpSync, globSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import type { SnapshotManifest } from "../../packages/contracts/src/index";
import { repositoryIn, write, writeProgram } from "../../packages/git/src/made-repository";
import type { TestRepository } from "../../packages/git/src/made-repository";
import { countDraws } from "../benchmark/route";
import { commandFolder, startCommand } from "../command";
import type { RunningCommand } from "../command";

// The built `mergemap` command on real repositories, from its link to what the reader shows.

const tabs = ["overview", "review-changes", "findings", "checks", "commits", "activity"];

let folders: Array<string> = [];
let started: Array<RunningCommand> = [];
test.afterEach(() => {
	for (const { child } of started) {
		child.kill("SIGKILL");
	}
	for (const folder of folders) {
		rmSync(folder, { recursive: true, force: true });
	}
	[folders, started] = [[], []];
});

function temporaryFolder(): string {
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "mergemap-command-")));
	folders.push(folder);
	return folder;
}

/** What a test runs the command on, with a Git configuration and a data folder of its own. */
interface Checkout extends TestRepository {
	env: NodeJS.ProcessEnv;
	base: string;
	head: string;
}

type Files = Record<string, string | Buffer>;
/** Commits the working files, and gives the commit's ID. */
function commit(repository: TestRepository, files: Files): string {
	for (const [path, content] of Object.entries(files)) {
		write(repository.folder, path, content);
	}
	repository.git("add", "--all");
	repository.git("commit", "--quiet", "-m", "change");
	return repository.git("rev-parse", "HEAD");
}

/** A checkout on the pushed branch `feature`, whose `change` came after `before` on `main`. */
function checkout(before: Files, change: (repository: TestRepository) => Files): Checkout {
	const home = temporaryFolder();
	write(
		home,
		".gitconfig",
		"[user]\n\tname = Test\n\temail = test@example.test\n[init]\n\tdefaultBranch = main\n",
	);
	const env = {
		...process.env,
		HOME: home,
		XDG_CONFIG_HOME: join(home, ".config"),
		GIT_CONFIG_NOSYSTEM: "1",
		MERGEMAP_HOME: join(home, "data"),
	};
	const [remote, folder] = [join(home, "remote.git"), join(home, "checkout")];
	mkdirSync(folder);
	execFileSync("git", ["init", "--quiet", "--bare", remote], { env, stdio: "pipe" });
	const repository = repositoryIn(folder, env);
	repository.git("init", "--quiet");
	const base = commit(repository, before);
	repository.git("remote", "add", "origin", remote);
	repository.git("push", "--quiet", "origin", "main");
	repository.git("checkout", "--quiet", "-b", "feature");
	const head = commit(repository, change(repository));
	repository.git("push", "--quiet", "origin", "feature");
	return { ...repository, env, base, head };
}

const oneChange = () =>
	checkout({ "src/a.ts": "one\ntwo\nthree\n", "src/same.ts": "same\n" }, () => ({
		"src/a.ts": "one\n2\nthree\n",
	}));

/** Starts the command with no browser, since the test opens the link itself. */
function start({ folder: cwd, env }: Checkout, folder?: string): RunningCommand {
	const command = startCommand({ cwd, env, folder, args: ["--no-open"] });
	started.push(command);
	return command;
}

/** Everything the page's console says of its policy, and each error no one caught. */
function problemsOf(page: Page): Array<string> {
	const problems: Array<string> = [];
	page.on("pageerror", ({ message }) => problems.push(message));
	page.on("console", (message) => {
		if (message.type() === "error" || /content security policy/i.test(message.text())) {
			problems.push(message.text());
		}
	});
	return problems;
}

/** Opens a link, and gives the manifest the page was served. */
async function open(page: Page, link: string): Promise<SnapshotManifest> {
	const served = page.waitForResponse((response) =>
		/\/api\/v1\/reviews\/[^/]+$/.test(response.url()),
	);
	await page.goto(link);
	const { manifest }: { manifest: SnapshotManifest } = await (await served).json();
	await expect(page.locator(".review-columns")).toBeVisible();
	return manifest;
}
const addressOf = (page: Page, tab: string, query = "") =>
	`${new URL(page.url()).pathname.split("/").slice(0, 3).join("/")}/${tab}${query}`;
const at = (page: Page, tab: string, query?: string) =>
	page.goto(new URL(addressOf(page, tab, query), page.url()).href);

const code = (page: Page) => page.getByRole("region", { name: "Code diff" });
const details = (page: Page) => page.getByRole("region", { name: "Impact details" });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const line = (page: Page, text: string) => code(page).locator("tr[data-line]", { hasText: text });

test("C1: C19: one command prints the comparison and opens it, down to a first patch", async ({
	page,
}) => {
	const repository = oneChange();
	const command = start(repository);
	const link = await command.link();
	const [base, head] = ["origin/main", "HEAD"].map((name) => repository.git("rev-parse", name));

	expect(command.output()).toContain(`Target  ${base}  origin/main\n`);
	expect(command.output()).toContain(`Base    ${base}  the merge base\n`);
	expect(command.output()).toContain(`Head    ${head}  feature\n`);
	const { comparison } = await open(page, link);
	expect(comparison).toMatchObject({ base, head });
	await expect(page).toHaveURL(/\/review-changes\?.*file=/);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("feature");
	await expect(page.locator("header.top code")).toHaveText([
		String(base).slice(0, 7),
		String(head).slice(0, 7),
	]);
	await expect(line(page, "two")).toBeVisible();
	await expect(code(page).locator('tr[data-line="new-2"]')).toContainText("2");
});

/** The comparison as Git's raw output has it: a letter and the paths of each file. */
function rawDiff({ git, base, head }: Checkout): Array<string> {
	const parts = git("diff", "--raw", "-z", "-M", "--no-abbrev", base, head).split("\0");
	const files: Array<string> = [];
	while (parts.length > 1) {
		const letter = parts.shift()?.split(" ").at(-1)?.[0] ?? "";
		files.push([letter, ...parts.splice(0, letter === "R" ? 2 : 1)].join(" "));
	}
	return files.sort();
}

const treeRows = (page: Page) =>
	page.getByRole("tree", { name: "Changed files" }).locator("[data-file]");

/**
 * Opens each file from its row in Tree, and gives a letter and the paths of each row, as `rawDiff` does.
 * Each file has to say that it wasn't analyzed, with its reason, or nothing when `reasonOf` has none.
 */
async function readTree(
	page: Page,
	files: SnapshotManifest["files"],
	reasonOf: (path: string) => string | undefined,
): Promise<Array<string>> {
	await at(page, "review-changes", "?view=tree");
	const rows = treeRows(page);
	await expect(rows.first()).toBeVisible();
	const ids = await rows.evaluateAll((all) => all.map((row) => row.getAttribute("data-file")));
	const letters = { added: "A", modified: "M", removed: "D", renamed: "R" };
	const shown: Array<string> = [];
	for (const id of ids) {
		await rows
			.and(page.locator(`[data-file="${id}"]`))
			.first()
			.click();
		const file = files.find(({ fileId }) => fileId === id);
		const path = file?.newPath ?? file?.oldPath ?? "";
		await expect(code(page).locator(".diff-path")).toHaveAttribute("title", path);
		const reason = reasonOf(path);
		await (reason === undefined
			? expect(code(page)).not.toContainText(/(Not|Partly) analyzed\./)
			: expect(code(page)).toContainText(`Not analyzed. ${reason}`));
		const from = code(page).locator(".diff-moves dd");
		const paths = file?.status === "renamed" ? [await from.innerText(), path] : [path];
		shown.push([file && letters[file.status], ...paths].join(" "));
	}
	return shown.sort();
}

test("C2: Tree lists what git diff lists, and nothing else", async ({ page }) => {
	const moved = Array.from({ length: 20 }, (_, index) => `line(${index});\n`).join("");
	const owners = {
		version: 1,
		systems: [
			{
				id: "app",
				name: "App",
				subsystems: [
					{ id: "one", name: "One", paths: ["src/", "shared.ts"] },
					{ id: "two", name: "Two", paths: ["shared.ts", "assets/"] },
				],
			},
		],
	};
	const repository = checkout(
		{
			"codespace.json": JSON.stringify(owners),
			"src/removed.ts": "removed\n",
			"src/old name.ts": moved,
			"shared.ts": "shared\n",
			"src/same.ts": "same\n",
			"assets/logo.bin": Buffer.from([0, 1, 2]),
		},
		({ git }) => {
			git("rm", "--quiet", "src/removed.ts");
			git("mv", "src/old name.ts", "src/new näme.ts");
			return {
				"src/added.ts": "added\n",
				"src/new näme.ts": `${moved}more\n`,
				"shared.ts": "shared.by(two);\n",
				"assets/logo.bin": Buffer.from([0, 1, 3]),
				"notes/plan.unknown": "no adapter\n",
			};
		},
	);
	const listed = rawDiff(repository);
	expect(listed.map(([letter]) => letter).join("")).toBe("AAMMDR".split("").sort().join(""));

	const { files } = await open(page, await start(repository).link());
	expect(files.find(({ newPath }) => newPath === "shared.ts")?.ownerIds).toHaveLength(2);
	const reasons = new Map([
		["assets/logo.bin", "This file is binary."],
		["notes/plan.unknown", "No adapter reads this file."],
	]);
	// Each once, the file with two owners too. The adapter links the others whole.
	expect(await readTree(page, files, (path) => reasons.get(path))).toEqual(listed);
	await treeRows(page)
		.and(page.getByRole("treeitem", { name: "logo.bin" }))
		.click();
	await expect(code(page)).toContainText("This is a binary file.");
});

test("C3: a change that no adapter reads is whole in Tree, and no tab claims more than was read", async ({
	page,
}) => {
	const moved = Array.from({ length: 20 }, (_, index) => `line ${index}\n`).join("");
	const [edited, binary] = ["lib/kept.unknown", "assets/logo.bin"];
	const unread = checkout(
		{
			[edited]: "one\n",
			[binary]: Buffer.from([0, 1, 2]),
			"lib/removed.unknown": "removed\n",
			"lib/old name.unknown": moved,
			"lib/same.unknown": "same\n",
		},
		({ git }) => {
			git("rm", "--quiet", "lib/removed.unknown");
			git("mv", "lib/old name.unknown", "lib/new näme.unknown");
			return {
				[edited]: "two\n",
				[binary]: Buffer.from([0, 1, 3]),
				"lib/new näme.unknown": `${moved}more\n`,
				"notes/added.unknown": "added\n",
			};
		},
	);
	const listed = rawDiff(unread);
	expect(listed.map(([letter]) => letter).join("")).toBe("ADMMR");

	const { files, coverage } = await open(page, await start(unread).link());
	const reasonOf = (path: string) =>
		path === binary ? "This file is binary." : "No adapter reads this file.";
	expect(await readTree(page, files, reasonOf)).toEqual(listed);
	expect(new Set(coverage.map(({ capabilities }) => capabilities.semantics.status))).toEqual(
		new Set(["unavailable"]),
	);
	for (const tab of tabs) {
		await at(page, tab);
		await expect(page).toHaveURL(/[?&]comparison=/);
		const closed = page.locator("main details:not([open]) > summary");
		for (let left = await closed.count(); left > 0; left -= 1) {
			await closed.first().click();
			await expect(closed).toHaveCount(left - 1);
		}
		await expect(page.locator("main")).not.toContainText("No dependencies");
		await expect(page.locator("main")).not.toContainText(
			"Every connection this change touches is on the map.",
		);
	}
	await at(page, "overview", `?file=${files.find(({ newPath }) => newPath === edited)?.fileId}`);
	const total = listed.length;
	await expect(page.getByText(`${total} files with unresolved coverage`)).toBeVisible();
	await expect(page.locator("summary", { hasText: "changed files" })).toHaveText(
		`${total} changed files · ${total} file-only`,
	);
	await expect(details(page)).toContainText("Not analyzed. No adapter reads this file.");
	await expect(details(page)).toContainText("Dependencies weren't analyzed.");
	await expect(
		page.getByText(
			"The systems and subsystems are a guess from the folders, since this revision has no usable codespace.json.",
		),
	).toBeVisible();
});

test("C17 Findings, Checks and Activity open on a review whose checks nobody could read", async ({
	page,
}) => {
	const problems = problemsOf(page);
	await open(page, await start(oneChange()).link());
	for (const [tab, text] of [
		["findings", "This review has no findings."],
		["checks", "This comparison has no pull request here, so Mergemap doesn't know its checks."],
		["activity", "Nothing has happened here yet."],
	] as const) {
		await at(page, tab);
		await expect(page.getByText(text)).toBeVisible();
	}
	expect(problems).toEqual([]);
});

test("C7: after a failed analysis the earlier review opens, and says why it's that one", async ({
	page,
}) => {
	const repository = oneChange();
	const first = start(repository);
	await first.link();
	await first.ended("SIGINT");
	commit(repository, { "src/a.ts": "one\n2, later\nthree\n" });

	const folder = join(temporaryFolder(), "dist");
	cpSync(commandFolder, folder, { recursive: true });
	const [engine = ""] = globSync("*/mergemap-engine", { cwd: folder });
	writeProgram(folder, engine, "exit 3");
	await open(page, await start(repository, folder).link());

	const alert = (text: string) => page.getByRole("alert").filter({ hasText: text });
	await expect(alert("The engine ended with exit code 3.")).toBeVisible();
	const [base, head] = [repository.base, repository.head].map((id) => id.slice(0, 7));
	await expect(alert(`This is the earlier review, from ${base} to ${head}.`)).toBeVisible();
	await expect(line(page, "two")).toBeVisible();
	await expect(code(page)).not.toContainText("later");
});

test("C14: a reviewer's work is there in the next run, on another port and in another browser", async ({
	page,
	browser,
}) => {
	const repository = oneChange();
	const first = start(repository);
	await open(page, await first.link());
	await button(page, "Comment on line 2").click();
	await page.getByRole("textbox", { name: "Comment on line 2" }).fill("Why 2?");
	await button(page, "Add comment").click();
	await expect(code(page).locator("[data-comment]")).toContainText("Why 2?");
	await button(page, "Comment on line 3").click();
	await page.getByRole("textbox", { name: "Comment on line 3" }).fill("Not done yet");
	await expect(page.getByText("Saved on this machine", { exact: true })).toBeVisible();
	await button(page, "Mark & next").click();
	await expect(page.locator(".review-progress")).toContainText("1 of 1");
	await button(page, "Finish review").click();
	const dialog = page.getByRole("dialog");
	await dialog.getByLabel("Approve").check();
	await dialog.getByRole("button", { name: "Save decision" }).click();
	await expect(dialog).toBeHidden();
	const { port } = new URL(page.url());
	await first.ended("SIGINT");

	const context = await browser.newContext();
	const later = await context.newPage();
	await open(later, await start(repository).link());
	expect(new URL(later.url()).port).not.toBe(port);
	await expect(code(later).locator("[data-comment]")).toContainText("Why 2?");
	await expect(later.locator(".review-progress")).toContainText("1 of 1");
	await expect(later.getByText(/^Approved at/)).toBeVisible();
	await button(later, "Continue your draft on line 3").click();
	await expect(later.getByRole("textbox", { name: "Comment on line 3" })).toHaveValue(
		"Not done yet",
	);
	await context.close();
});

/** What `git diff` lists between two commits, each with the paths that the page names it by. */
const changedPaths = ({ git }: Checkout, from: string, to: string): Array<string> =>
	git("diff", "--name-status", "-M", from, to)
		.split("\n")
		.map((row) => row.split("\t").at(-1) ?? "")
		.sort();

const twentyLines = (name: string) =>
	Array.from({ length: 20 }, (_, index) => `${name} ${index}\n`).join("");

test("comparisons: C1 C2 after a push, the page opens what changed since the review, and the one before", async ({
	page,
}) => {
	const repository = checkout(
		{
			"src/a.ts": twentyLines("a"),
			"src/old-name.ts": twentyLines("moved"),
			"src/gone.ts": twentyLines("gone"),
		},
		() => ({ "src/a.ts": twentyLines("a").replace("a 3", "a three") }),
	);
	const command = start(repository);
	await open(page, await command.link());
	const strip = page.getByRole("region", { name: "Open comparison" });
	const follow = (name: string) => strip.getByRole("link", { name, exact: true }).click();
	const expectOpen = (title: string, from: string, to: string) =>
		expect(strip.locator("#open-comparison")).toHaveText(
			`${title} from ${from.slice(0, 7)} to ${to.slice(0, 7)}`,
		);
	await expectOpen("Latest comparison", repository.base, repository.head);
	await expect(strip).toContainText("This is the review's first comparison.");
	await button(page, "Finish review").click();
	await page.getByRole("dialog").getByRole("textbox").fill("Good so far.");
	await button(page, "Save decision").click();
	await expect(page.getByRole("dialog")).toHaveCount(0);
	await command.ended("SIGINT");

	repository.git("mv", "src/old-name.ts", "src/new-name.ts");
	repository.git("rm", "--quiet", "src/gone.ts");
	const head = commit(repository, {
		"src/a.ts": twentyLines("a").replace("a 3", "a three").replace("a 9", "a nine"),
		"src/added.ts": twentyLines("added"),
		"logo.png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]),
	});
	repository.git("push", "--quiet", "origin", "feature");
	await open(page, await start(repository).link());
	await expectOpen("Latest comparison", repository.base, head);

	const expectFiles = async (from: string, to: string) => {
		await page.locator(".navigator").getByRole("button", { name: "Tree", exact: true }).click();
		const expected = changedPaths(repository, from, to);
		const rows = page.locator(".navigator [data-file]");
		await expect(rows).toHaveCount(expected.length);
		const paths: Array<string> = [];
		for (const row of await rows.all()) {
			await row.click();
			await expect(row).toHaveAttribute("aria-current", "true");
			paths.push((await code(page).locator(".diff-path").getAttribute("title")) ?? "");
		}
		expect(paths.sort()).toEqual(expected);
	};
	await follow("Changes since your review");
	await expectOpen("Changes since your review", repository.head, head);
	expect(changedPaths(repository, repository.head, head)).toHaveLength(5);
	await expectFiles(repository.head, head);

	await follow("Previous comparison");
	await expectOpen("Earlier comparison", repository.base, repository.head);
	await expectFiles(repository.base, repository.head);
	await expect(line(page, "a three")).toBeVisible();
	await expect(line(page, "a nine")).toHaveCount(0);
	await expect(page.locator(".review-decision")).toContainText("Commented at");

	await follow("Open this file in the latest comparison");
	await expectOpen("Latest comparison", repository.base, head);
	await expect(line(page, "a nine")).toBeVisible();
	await expect(button(page, "Mark & next")).toBeVisible();
});

/** Files with the same line, whose edit is a group. The last one has more that changes. */
const repeatedEdit = (names: Array<string>): Checkout => {
	const filesWith = (clock: string, more = ""): Files =>
		Object.fromEntries(
			names.map((name) => [
				`src/${name}.ts`,
				`use(${clock});\n${name === names.at(-1) ? more : ""}end();\n`,
			]),
		);
	return checkout(filesWith("oldClock"), () => filesWith("newClock", "more();\n"));
};
const navigatorOn = (page: Page) => page.getByRole("navigation", { name: "Review navigator" });
const edit = "Replace “use(oldClock);” with “use(newClock);”";
const expectProgress = (page: Page, count: number, total: number) =>
	expect(page.locator(".review-progress")).toHaveText(`${count} of ${total} reviewed`);
/** Opens the one group of a review, which the address names from then on. */
async function openGroup(page: Page): Promise<void> {
	await at(page, "review-changes", "?view=patterns");
	await navigatorOn(page).getByRole("button", { name: edit }).click();
	await expect(page.locator(".group-reader")).toContainText("use(newClock);");
}

test("group: C5 a repeated edit is marked at once, and its undo leaves the mark made by hand", async ({
	page,
}) => {
	await open(page, await start(repeatedEdit(["a", "b", "c", "d"])).link());
	await openGroup(page);
	const navigator = navigatorOn(page);
	await expect(navigator.locator(".nav-group-edit")).toHaveText(edit);
	await expect(navigator).toContainText("3 files, 3 occurrences");
	await expect(navigator).toContainText("Not in the group: 1 file");
	await button(page, "Open its full diff").click();
	await expect(code(page).locator(".diff-path")).toHaveAttribute("title", "src/a.ts");
	await button(page, "Reviewed").click();
	await expectProgress(page, 1, 4);

	await button(page, "Review as a group: 2 files").click();
	await button(page, "Mark 2 files as reviewed").click();
	await expectProgress(page, 3, 4);
	await page.reload();
	await expectProgress(page, 3, 4);
	await button(page, "Undo 2 marks").click();
	await expectProgress(page, 1, 4);
	await expect(button(page, "Reviewed")).toHaveAttribute("aria-pressed", "true");
});

test("group: C7 a page of an older run marks nothing of a group that changed, and opens it as it is now", async ({
	page,
}) => {
	const repository = repeatedEdit(["a", "b", "c", "d", "e"]);
	await open(page, await start(repository).link());
	await openGroup(page);
	await button(page, "Review as a group: 4 files").click();

	commit(repository, { "src/b.ts": "use(newClock);\nother();\nend();\n" });
	repository.git("push", "--quiet", "origin", "feature");
	await start(repository).link();
	await button(page, "Mark 4 files as reviewed").click();
	await expect(page.getByRole("dialog").getByRole("alert")).toHaveText(
		"This group has changed since you opened it, so nothing was marked.",
	);
	await expectProgress(page, 0, 5);
	await button(page, "Open the group as it is now").click();
	await expect(page.getByRole("dialog")).toHaveCount(0);
	await expect(navigatorOn(page)).toContainText("3 files, 3 occurrences");
	await expect(navigatorOn(page)).toContainText("Not in the group: 2 files");
	await expectProgress(page, 0, 5);
	await button(page, "Review as a group: 3 files").click();
	await button(page, "Mark 3 files as reviewed").click();
	await expectProgress(page, 3, 5);
	await expect(button(page, "Undo 3 marks")).toBeVisible();
});

/** Three files with the same line, so an edit of it is a group. */
const threeFiles = (clock: string): Files =>
	Object.fromEntries(["a", "b", "c"].map((name) => [`src/${name}.ts`, `use(${clock});\n`]));

test("comparisons: C3 a group of the latest comparison isn't denied once it's the earlier one", async ({
	page,
}) => {
	const repository = checkout(threeFiles("oldClock"), () => threeFiles("newClock"));
	const command = start(repository);
	await open(page, await command.link());
	const navigator = page.getByRole("navigation", { name: "Review navigator" });
	const showPatterns = () => button(page, "Patterns").click();
	await showPatterns();
	await expect(navigator.locator("[data-pattern]")).toHaveCount(1);
	await button(page, "Finish review").click();
	await page.getByRole("dialog").getByRole("textbox").fill("Good so far.");
	await button(page, "Save decision").click();
	await expect(page.getByRole("dialog")).toHaveCount(0);
	await command.ended("SIGINT");

	commit(repository, threeFiles("lastClock"));
	repository.git("push", "--quiet", "origin", "feature");
	await open(page, await start(repository).link());
	const strip = page.getByRole("region", { name: "Open comparison" });
	for (const name of ["Previous comparison", "Changes since your review"]) {
		await strip.getByRole("link", { name, exact: true }).click();
		await expect(strip).toContainText("This comparison is read-only.");
		await showPatterns();
		await expect(navigator).toContainText(
			"Repeated changes aren't known in this comparison. Look for them in the latest one.",
		);
		await expect(navigator).not.toContainText("No change repeats");
	}
	await strip.getByRole("link", { name: "Latest comparison", exact: true }).click();
	await showPatterns();
	await expect(navigator.locator("[data-pattern]")).toHaveCount(1);
});

test("follow: C24 a page of an older run says that the review moved on, and goes on with the later comparison", async ({
	page,
	context,
}) => {
	const repository = checkout(threeFiles("oldClock"), () => threeFiles("newClock"));
	const older = start(repository);
	const own = await open(page, await older.link());
	const head = commit(repository, { ...threeFiles("lastClock"), "src/added.ts": "added();\n" });
	repository.git("push", "--quiet", "origin", "feature");
	const link = await start(repository).link();
	const movedOn = page.getByRole("alert").filter({ hasText: "This review has moved on" });
	await expect(movedOn).toHaveCount(0);

	// The page still reads what it shows, and a mark on it is refused.
	await page.locator(".navigator").getByRole("button", { name: "Tree", exact: true }).click();
	await page.locator(".navigator [data-file]").last().click();
	await expect(line(page, "newClock").first()).toBeVisible();
	await button(page, "Reviewed").click();
	await expect(movedOn).toHaveText(
		"This review has moved on since this page opened, so what you do here isn't saved. Open it as it is now.",
	);
	await expect(button(page, "Reviewed")).toHaveAttribute("aria-pressed", "false");

	await movedOn.getByRole("link", { name: "Open it as it is now" }).click();
	const strip = page.getByRole("region", { name: "Open comparison" });
	await expect(strip.locator("#open-comparison")).toHaveText(
		`Latest comparison from ${own.comparison.base.slice(0, 7)} to ${head.slice(0, 7)}`,
	);
	await expect(page.getByRole("alert")).toHaveCount(0);
	await button(page, "Patterns").click();
	await expect(page.locator(".navigator [data-pattern]")).toHaveCount(1);
	await page.locator(".navigator").getByRole("button", { name: "Tree", exact: true }).click();
	await page.locator(".navigator [data-file]").last().click();
	await expect(line(page, "lastClock").first()).toBeVisible();
	await button(page, "Reviewed").click();
	await expect(button(page, "Reviewed")).toHaveAttribute("aria-pressed", "true");
	const marked = new URL(page.url()).searchParams.get("file");

	const later = await context.newPage();
	await open(later, link);
	await at(later, "review-changes", `?file=${marked}`);
	await expect(button(later, "Reviewed")).toHaveAttribute("aria-pressed", "true");
});

test("C15: the six tabs break no rule of the policy, which runs no script but the app's", async ({
	page,
}) => {
	const problems = problemsOf(page);
	await open(page, await start(oneChange()).link());
	for (const tab of tabs) {
		const response = await at(page, tab);
		const policy = response?.headers()["content-security-policy"] ?? "";
		expect(policy).toMatch(/^default-src 'none'; script-src 'self' /);
		expect(policy).not.toMatch(/unsafe-|https?:|\*/);
		await expect(page).toHaveURL(/[?&]comparison=/);
		await page.waitForLoadState("networkidle");
	}
	expect(problems).toEqual([]);

	const ran = await page.evaluate(async () => {
		const script = document.createElement("script");
		script.textContent = "window.wasRun = true";
		document.body.append(script);
		const other = document.createElement("script");
		other.src = "http://127.0.0.1:9/other.js";
		const refused = new Promise((resolve) => {
			other.addEventListener("error", resolve);
		});
		document.body.append(other);
		await refused;
		return "wasRun" in window;
	});
	expect(ran).toBe(false);
	expect(problems.filter((text) => /content security policy/i.test(text))).toHaveLength(2);
});

const described = (scope: string, owner: string, body: string) =>
	`---\nscope: ${scope}\nowner: ${owner}\n---\n\n${body}\n`;
const describedFiles = {
	"codespace.json": JSON.stringify({
		version: 1,
		systems: [
			{ id: "core", name: "Core", subsystems: [{ id: "jobs", name: "Jobs", paths: ["src/"] }] },
		],
	}),
	"src/run.ts": "export const run = 1;\n",
	"src/idle.ts": "export const idle = 1;\n",
	"tools/loose.ts": "export const loose = 1;\n",
	".mergemap/behavior/core.md": described("system", "core", "Runs jobs once."),
	".mergemap/behavior/jobs.md": described("subsystem", "jobs", "## Old\n\nWas here."),
	".mergemap/behavior/run.md": described("file", "src/run.ts", "Starts a job."),
	".mergemap/behavior/idle.md": described("file", "src/idle.ts", "Waits a second."),
	".mergemap/behavior/loose.md": described("file", "tools/loose.ts", "Cleans up daily."),
};
const behavior = (page: Page) => page.getByRole("region", { name: "Behavior diff" });
const scope = (page: Page, name: string) =>
	behavior(page).getByRole("navigation").getByRole("button", { name, exact: true }).click();
const fileIn = ({ files, unchangedFiles }: SnapshotManifest, path: string) =>
	files.find(({ newPath }) => newPath === path)?.fileId ??
	unchangedFiles.find((file) => file.path === path)?.fileId;

test("descriptions: each scope shows its old and its new wording", async ({ page }) => {
	const repository = checkout(describedFiles, () => ({
		"src/run.ts": "export const run = 2;\n",
		".mergemap/behavior/core.md": described("system", "core", "Runs jobs twice."),
		".mergemap/behavior/jobs.md": described("subsystem", "jobs", "## New\n\nIs here now."),
		".mergemap/behavior/run.md": described("file", "src/run.ts", "Starts two jobs."),
	}));
	const manifest = await open(page, await start(repository).link());
	await at(page, "review-changes", `?file=${fileIn(manifest, "src/run.ts")}`);
	await scope(page, "Core");
	await expect(behavior(page).locator("del")).toHaveText("Runs jobs once.");
	await expect(behavior(page).locator("ins")).toHaveText("Runs jobs twice.");
	await scope(page, "Jobs");
	await expect(behavior(page).locator("em")).toHaveText(["Undocumented", "No longer documented"]);
	await expect(behavior(page).locator("ins")).toContainText("Is here now.");
	await expect(behavior(page).locator("del")).toContainText("Was here.");
	await scope(page, "run.ts");
	await expect(behavior(page).locator("del")).toHaveText("Starts a job.");
	await expect(behavior(page).locator("ins")).toHaveText("Starts two jobs.");
});

test("descriptions: changed code with the same wording has no description change", async ({
	page,
}) => {
	const repository = checkout(describedFiles, () => ({
		"src/run.ts": "export const run = 2;\n",
	}));
	const manifest = await open(page, await start(repository).link());
	await at(page, "review-changes", `?file=${fileIn(manifest, "src/run.ts")}`);
	for (const name of ["Core", "Jobs", "run.ts"]) {
		await scope(page, name);
		await expect(behavior(page)).toContainText("No description change");
	}
});

test("descriptions: a file whose code stays the same shows its wording, with an owner or none", async ({
	page,
}) => {
	const repository = checkout(describedFiles, () => ({
		".mergemap/behavior/idle.md": described("file", "src/idle.ts", "Waits a minute."),
		".mergemap/behavior/loose.md": described("file", "tools/loose.ts", "Cleans up weekly."),
	}));
	const manifest = await open(page, await start(repository).link());
	for (const areaName of ["Core", "Jobs"]) {
		await at(page, "overview");
		await details(page).getByRole("button", { name: /^Core/ }).click();
		if (areaName === "Jobs") {
			await details(page).getByRole("button", { name: /^Jobs/ }).click();
		}
		await expect(details(page).locator(".impact-place")).toHaveText(areaName);
		await expect(details(page).locator("del")).toHaveText("Waits a second.");
		await expect(details(page).locator("ins")).toHaveText("Waits a minute.");
	}
	await at(page, "overview");
	await expect(details(page)).toContainText("Files with no single owner");
	await details(page)
		.getByRole("button", { name: /^loose\.ts/ })
		.click();
	await expect(details(page).locator("ins")).toHaveText("Cleans up weekly.");
	await details(page).getByRole("link", { name: "Open this file" }).click();
	await expect(page).toHaveURL(new RegExp(`file=${fileIn(manifest, "tools/loose.ts")}`));
	await expect(behavior(page).locator("del")).toHaveText("Cleans up daily.");
	await expect(behavior(page).locator("ins")).toHaveText("Cleans up weekly.");
});

/** Lines that no test cites, so what's between two of them is outside the diff's context. */
const filler = (word: string) =>
	Array.from({ length: 20 }, (_, index) => `// ${word} ${index + 1}\n`).join("");
/** A module whose `start` changes, whose `steady` stays, and whose `drop` can go. */
const runner = (value: number, before = "") =>
	`${before}export function start() {\n\treturn ${value};\n}\n${filler("early")}export function steady() {\n\treturn "still";\n}\n${filler("late")}`;
const dropped = "export function drop() {\n\treturn 9;\n}\n";
const long = `export function long() {\n${"\t// more\n".repeat(338)}}\n`;
const sectionsOf = (bodies: Record<string, string>) =>
	described(
		"subsystem",
		"jobs",
		Object.entries(bodies)
			.map(([id, body]) => `## ${id}\n\n${body}\n`)
			.join("\n"),
	);

/** A change whose descriptions cite code that it moves, keeps, deletes and never had. */
const citingChange = (added: Record<string, string> = {}, more: Files = {}) =>
	checkout(
		{
			...describedFiles,
			"src/run.ts": runner(1) + dropped,
			"src/same.ts": `${filler("early")}export const same = "same";\n${filler("late")}`,
			"src/long.ts": long,
			".mergemap/behavior/jobs.md": sectionsOf({
				Starts: "[Starts](/src/run.ts#start) once.",
				Breaks: "It [drops](/src/run.ts#drop) always.",
			}),
		},
		() => ({
			"src/run.ts": runner(2, "// one\n// two\n"),
			".mergemap/behavior/jobs.md": sectionsOf({
				Starts: "[Starts](/src/run.ts#start) twice.",
				Breaks: "It [drops](/src/run.ts#drop) always.",
				...added,
			}),
			...more,
		}),
	);
/** A section of the behavior diff, by the heading that its text begins with. */
const section = (page: Page, heading: string) =>
	behavior(page)
		.locator(".behavior-section")
		.filter({ has: page.locator("ins", { hasText: new RegExp(`^${heading}\\b`) }) });
const citedLines = (page: Page) => code(page).getByRole("region", { name: "Cited lines" });
const markedIn = (page: Page) => citedLines(page).locator("tr[aria-current]");

test("citations: a link opens its lines", async ({ page }) => {
	const problems = problemsOf(page);
	const repository = citingChange({
		Steady: "It is [steady](../../src/run.ts#steady).",
		Same: "[The same](/src/same.ts#L21) as before.",
		Long: "[Long](/src/long.ts#long).",
		Two: "[One](/src/same.ts#L1) and [two](/src/same.ts#L40-L41).",
	});
	const manifest = await open(page, await start(repository).link());
	await at(page, "review-changes", `?file=${fileIn(manifest, "src/run.ts")}&scope=subsystem`);

	// Inside a hunk, each wording on its own side.
	const marked = code(page).locator("tr[data-cited]");
	await section(page, "Starts").getByRole("button", { name: "run.ts, old lines 1 to 3" }).click();
	await expect(marked).toHaveCount(3);
	await expect(marked.nth(1)).toContainText("return 1;");
	await expect(marked.nth(0)).toBeFocused();
	await section(page, "Starts").getByRole("button", { name: "run.ts, lines 3 to 5" }).click();
	await expect(marked).toHaveCount(3);
	await expect(marked.nth(1)).toContainText("return 2;");
	await expect(marked.nth(0)).toBeFocused();
	await expect(citedLines(page)).toHaveCount(0);

	// Outside every hunk, in a block of its own.
	await section(page, "Steady").getByRole("button").click();
	await expect(citedLines(page)).toContainText("src/run.ts, lines 26 to 28");
	await expect(markedIn(page)).toHaveCount(3);
	await expect(markedIn(page).nth(1)).toContainText('return "still";');
	await expect(markedIn(page).nth(0)).toBeFocused();
	await expect(markedIn(page).nth(0)).toBeInViewport();
	await expect(citedLines(page).locator("tbody tr")).toHaveCount(9);
	await page.reload();
	await expect(markedIn(page)).toHaveCount(3);

	// In a file that the change leaves as it is.
	await section(page, "Same").getByRole("button").click();
	await expect(code(page)).toContainText("This file isn't changed here.");
	await expect(code(page).locator(".diff-path")).toHaveText("src/same.ts");
	await expect(markedIn(page)).toHaveText(/^21.*export const same = "same";$/);
	await expect(markedIn(page)).toBeFocused();
	// Its second place goes by its line, and keeps its whole range until the page is left.
	await section(page, "Two").getByRole("button", { name: "same.ts, lines 40 to 41" }).click();
	await expect(markedIn(page)).toHaveCount(2);
	await expect(markedIn(page).nth(0)).toBeFocused();
	await page.reload();
	await expect(markedIn(page)).toHaveText(/^40/);
	// One that is too long to show whole.
	await at(page, "review-changes", `?file=${fileIn(manifest, "src/run.ts")}&scope=subsystem`);
	await section(page, "Long").getByRole("button").click();
	await expect(markedIn(page)).toHaveCount(200);
	await expect(citedLines(page)).toContainText("Lines 1 to 200 of 340 are shown.");
	expect(problems).toEqual([]);

	// Line 42 is the first one past the end, and 3 lines around it are there.
	for (const number of [42, 999]) {
		await at(page, "review-changes", `?file=${fileIn(manifest, "src/same.ts")}&line=new-${number}`);
		await expect(citedLines(page)).toContainText(`This review has no line “new-${number}”.`);
	}
});

test("citations: a whole file selects no line", async ({ page }) => {
	const repository = citingChange({
		Whole: "All of [it](/src/run.ts).",
		Other: "All of [another](/src/same.ts).",
	});
	const manifest = await open(page, await start(repository).link());
	await at(page, "review-changes", `?file=${fileIn(manifest, "src/run.ts")}&scope=subsystem`);
	for (const [heading, name, path] of [
		["Other", "same.ts", "src/same.ts"],
		["Whole", "run.ts", "src/run.ts"],
	] as const) {
		await section(page, heading).getByRole("button", { name, exact: true }).click();
		await expect(code(page).locator(".diff-path")).toHaveText(path);
		await expect(code(page)).toBeFocused();
		await expect(code(page).locator("tr[aria-current]")).toHaveCount(0);
		await expect(citedLines(page)).toHaveCount(0);
		expect(new URL(page.url()).searchParams.get("line")).toBeNull();
	}
});

test("citations: a place that isn't there", async ({ page }) => {
	const targets = Array.from({ length: 7 }, (_, index) => `/src/absent${index}.ts`);
	const repository = citingChange(
		{ Missing: `Cites ${targets.map((target) => `[it](${target})`).join(" and ")}.` },
		Object.fromEntries(
			Array.from({ length: 6 }, (_, index) => [`.mergemap/behavior/bad${index}.md`, "No owner.\n"]),
		),
	);
	const manifest = await open(page, await start(repository).link());
	await at(page, "review-changes", `?file=${fileIn(manifest, "src/run.ts")}&scope=subsystem`);
	await expect(section(page, "Missing")).toContainText("Cites");
	await expect(section(page, "Missing").getByRole("button")).toHaveCount(0);
	// The one that the change broke is in the list too, beside the 7 that were never there.
	const list = page.locator(".citation-problems");
	await expect(list.getByRole("listitem")).toHaveCount(0);
	await list.getByText("Citations without a link: 8").click();
	await expect(list.getByRole("listitem")).toHaveCount(8);
	for (const target of targets) {
		await expect(list).toContainText(`there is no file \`${target.slice(1)}\``);
	}
	await expect(page.getByRole("alert").filter({ hasText: "bad0.md" })).toHaveCount(1);
});

test("citations: a finding stays resolved", async ({ page }) => {
	await open(page, await start(citingChange()).link());
	const detail = page.getByRole("region", { name: "Finding", exact: true });
	const status = detail.getByRole("definition").nth(1);
	await at(page, "findings");
	await page.getByRole("button", { name: /cites `drop`/ }).click();
	await expect(status).toHaveText("Open");
	await button(page, "Resolve finding").click();
	await expect(status).toHaveText("Resolved");
	await expect(button(page, "Reopen finding")).toBeFocused();
	await page.reload();
	await expect(status).toHaveText("Resolved");
	await button(page, "Reopen finding").click();
	await expect(status).toHaveText("Open");
	await page.reload();
	await expect(status).toHaveText("Open");

	// It leads to the code as it was.
	await detail.getByRole("link", { name: "run.ts, old lines 47 to 49" }).click();
	const marked = code(page).locator("tr[data-cited]");
	await expect(marked).toHaveCount(3);
	await expect(marked.nth(1)).toContainText("return 9;");
	await expect(marked.nth(0)).toBeFocused();
});

/** The most a printed time can stand for, in seconds. A short one prints as "less than 0.1 s". */
const seconds = (output: string, name: string): number =>
	Number(new RegExp(`^${name}: (?:less than )?(\\d+\\.\\d) s$`, "m").exec(output)?.[1]);

for (const { name, files } of [
	{ name: "a changed text", files: { "a.txt": "b\n" } },
	{ name: "one binary file", files: { "a.txt": Buffer.from([0, 1]) } },
]) {
	test(`C17: the terminal has three times for ${name}, and a late click adds to none`, async ({
		page,
	}) => {
		const command = start(checkout({ "a.txt": "a\n" }, () => files));
		const link = await command.link();
		const WAIT_MS = 3000;
		await page.waitForTimeout(WAIT_MS);
		const before = performance.now();
		await open(page, link);
		await command.printed(/^Usable map: .*\d s$/m);
		await command.printed(/^First patch: .*\d s$/m);
		const opening = (performance.now() - before) / 1000;
		const { output } = await command.ended("SIGINT");

		const analysis = seconds(output, "Analysis");
		expect(analysis).toBeGreaterThan(0);
		for (const milestone of ["Usable map", "First patch"]) {
			const time = seconds(output, milestone);
			expect(time).toBeGreaterThanOrEqual(analysis);
			// Both are rounded to a tenth, so each may be half of one off.
			expect(time).toBeLessThanOrEqual(analysis + opening + 0.1);
		}
		expect(output).not.toContain("not reached");
	});
}

const map = (page: Page) => page.getByRole("region", { name: "Impact map" });
const point = (page: Page, name: RegExp) =>
	map(page).locator(".impact-map-point").and(page.getByRole("button", { name }));

/** A page in one folder and what it imports in another. The change adds an import and drops one. */
const connected = () =>
	checkout(
		{
			"app/web/page.ts": 'import "../../lib/core/kept";\nimport "../../lib/core/gone";\n',
			"lib/core/kept.ts": "export const kept = 1;\n",
			"lib/core/gone.ts": "export const gone = 1;\n",
			"lib/core/fresh.ts": "export const fresh = 1;\n",
		},
		() => ({
			"app/web/page.ts": 'import "../../lib/core/kept";\nimport "../../lib/core/fresh";\n',
			"lib/core/kept.ts": "export const kept = 2;\n",
		}),
	);

test("C20: a connection of a real repository is on the map at each level, and in words beside it", async ({
	page,
}) => {
	await countDraws(page, 0);
	const manifest = await open(page, await start(connected()).link());
	await at(page, "overview");
	/** How many connections one drawing of the map has. */
	const curves = async () => {
		const before = await page.evaluate(() => ({ ...window.mapDraws }));
		await button(page, "Zoom in").press("ArrowLeft");
		await expect
			.poll(() => page.evaluate(() => window.mapDraws.draws))
			.toBeGreaterThan(before.draws);
		const after = await page.evaluate(() => ({ ...window.mapDraws }));
		return (after.edges - before.edges) / (after.draws - before.draws);
	};
	const importer = manifest.files.find(({ newPath }) => newPath === "app/web/page.ts");
	const subsystem = manifest.subsystems.find(({ id }) => id === importer?.ownerIds[0]);
	const system = manifest.systems.find(({ id }) => id === subsystem?.systemId);
	const places: Array<[string, string | undefined, RegExp]> = [
		["system", system?.name, new RegExp(`^${system?.name}, 1 file$`)],
		["subsystem", subsystem?.name, new RegExp(`^${subsystem?.name}, 1 file$`)],
		["file", "page.ts", /^page\.ts$/],
	];
	expect(system?.name).not.toBe(subsystem?.name);
	for (const [level, name, title] of places) {
		await expect(async () => {
			if ((await point(page, title).count()) === 0) {
				await button(page, "Zoom in").click();
			}
			await expect(point(page, title)).toBeAttached({ timeout: 200 });
		}).toPass({ timeout: 5000 });
		// One for each thing the change did: it kept an import, added one and removed one.
		expect(await curves(), level).toBe(3);
		await point(page, title).press("Enter");
		await expect(details(page).getByRole("heading", { level: 4 })).toHaveText(name ?? "");
		for (const sentence of [
			"page.ts imports kept.ts",
			"page.ts imports fresh.ts (added)",
			"page.ts imports gone.ts (removed)",
		]) {
			await expect(details(page).getByText(sentence, { exact: true }), level).toBeAttached();
		}
	}
});

/** A route, the operation it answers and the client that calls it. The change is in the route alone. */
const served = (text: string) => `from fastapi import FastAPI

app = FastAPI()


@app.post("/jobs/{job_id}/cancel")
def cancel(job_id: str) -> None:
    """${text}"""
`;
const clientAndHandler = () =>
	checkout(
		{
			"web/src/jobs.ts":
				'export const cancel = (jobId: string) =>\n\tfetch(`/jobs/${jobId}/cancel`, { method: "POST" });\n',
			"api/openapi.yaml":
				"openapi: 3.1.0\npaths:\n  /jobs/{id}/cancel:\n    post:\n      operationId: cancelJob\n",
			"api/app/main.py": served("Stops a job."),
		},
		() => ({ "api/app/main.py": served("Stops a job for good.") }),
	);

test("services: C10 a changed route shows the client that calls it, which has no mark of a change", async ({
	page,
}) => {
	const manifest = await open(page, await start(clientAndHandler()).link());
	expect(manifest.files).toHaveLength(1);
	const unchanged = manifest.unchangedFiles.map(({ path }) => path);
	expect(unchanged).toEqual(["api/openapi.yaml", "web/src/jobs.ts"]);
	const [handler] = manifest.files;
	const sentence = "jobs.ts sends HTTP requests to main.py";
	for (const viewport of [
		{ width: 1440, height: 900 },
		{ width: 390, height: 844 },
	]) {
		await page.setViewportSize(viewport);
		await at(page, "overview", `?file=${handler?.fileId}&scope=file`);
		await expect(details(page).getByText(sentence, { exact: true })).toBeVisible();
		await expect(details(page).getByText("Review this file")).toBeVisible();
		// A point counts the changed files it stands for, and the client's has none.
		await expect(point(page, /^api, 1 file$/)).toBeAttached();
		await expect(point(page, /^web, no changed files$/)).toBeAttached();
		await expect(map(page).getByText("Connections not drawn: 0")).toBeAttached();

		// The same connection from the other end, where nothing calls the file a changed one.
		await details(page).getByRole("button", { name: "jobs.ts", exact: true }).click();
		await expect(details(page).getByRole("heading", { level: 4 })).toHaveText("jobs.ts");
		await expect(details(page).getByText(sentence, { exact: true })).toBeVisible();
		await expect(details(page).getByText("Open this file")).toBeVisible();
		await expect(details(page).getByText("Review this file")).toHaveCount(0);
	}
});

test("C14: only tests changed, so the map says so, and shows them once it's asked", async ({
	page,
}) => {
	const repository = checkout(
		{ "src/a.ts": "export const a = 1;\n", "src/a.test.ts": 'import "./a";\n' },
		() => ({ "src/a.test.ts": 'import "./a";\n// More.\n' }),
	);
	await open(page, await start(repository).link());
	const status = map(page).getByRole("status");
	await expect(status).toContainText(
		"This change only touches test files, and the map hides them.",
	);
	await expect(point(page, /a\.test\.ts/)).toHaveCount(0);
	await status.getByRole("button", { name: "Show test files" }).click();
	await expect(status).toHaveText("");
	await expect(button(page, "Show test files")).toBeFocused();
	await expect(point(page, /a\.test\.ts/)).toHaveAttribute("aria-current", "true");
});

test("C10: fitting the connections makes no room for a test the map hides", async ({ page }) => {
	const repository = checkout(
		{
			"app/web/page.ts": 'import "./part";\n',
			"app/web/part.ts": "export {};\n",
			"tests/web/page.test.ts": 'import "../../app/web/page";\n',
		},
		() => ({
			"app/web/page.ts": 'import "./part";\n// More.\n',
			"app/web/part.ts": "export {};\n// More.\n",
			"tests/web/page.test.ts": 'import "../../app/web/page";\n// More.\n',
		}),
	);
	const manifest = await open(page, await start(repository).link());
	const file = manifest.files.find(({ newPath }) => newPath === "app/web/page.ts");
	const toggle = button(page, "Show test files");
	for (const [tab, query, test] of [
		["review-changes", `?file=${file?.fileId}&scope=file`, /^page\.test\.ts$/],
		["overview", `?area=${file?.ownerIds[0]}`, /^tests?\b/],
	] as const) {
		await at(page, tab, query);
		await expect(point(page, /./).first()).toBeAttached();
		await button(page, "Fit connections").click();
		// The camera stays as the tests come back, so it tells what the fit made room for.
		await toggle.click();
		await expect(point(page, test)).toHaveClass(/is-outside/);
		await button(page, "Fit connections").click();
		await expect(map(page).locator(".impact-map-point.is-outside")).toHaveCount(0);
		await toggle.click();
	}
});

test("C14: a place where only hidden tests changed says so, and offers to show them", async ({
	page,
}) => {
	const kept = { "lib/core/b.ts": "export const b = 1;\n" };
	const repository = checkout(
		{
			...kept,
			"app/web/page.ts": 'import "../../lib/core/b";\n',
			"lib/core/b.test.ts": 'import "./b";\n',
		},
		() => ({
			"app/web/page.ts": 'import "../../lib/core/b";\n// More.\n',
			"lib/core/b.test.ts": 'import "./b";\n// More.\n',
		}),
	);
	await open(page, await start(repository).link());
	const status = map(page).getByRole("status");
	const place = point(page, /1 test hidden/).first();
	const name = (await place.getAttribute("aria-label"))?.split(",")[0];
	await place.press("Enter");
	await expect(status).toContainText(`Only hidden tests changed in ${name}.`);
	await status.getByRole("button", { name: "Show test files" }).click();
	await expect(status).toHaveText("");
	await expect(point(page, new RegExp(`^${name}, 1 file$`))).toBeAttached();
});

test("C17: coverage of the change, of a root and of a file can be read on Overview", async ({
	page,
}) => {
	const repository = checkout(
		{
			"one/package.json": '{ "name": "one" }\n',
			"one/tsconfig.json": "{}\n",
			"one/a.ts": "export {};\n",
			"two/package.json": '{ "name": "two" }\n',
			"two/tsconfig.json": "{}\n",
			"two/cut.ts": "export {};\n",
			"two/data.json": "{}\n",
		},
		() => ({
			"one/a.ts": 'import "./gone";\nimport "./also";\n',
			"two/cut.ts": "function (((\n",
			"two/data.json": '{ "a": 1 }\n',
		}),
	);
	const manifest = await open(page, await start(repository).link());
	const file = manifest.files.find(({ newPath }) => newPath === "one/a.ts");
	await at(page, "overview");
	const coverage = page.locator(".overview-coverage");
	const line = coverage.locator("summary");
	await expect(line).toHaveText(
		"3 changed files · 1 parsed · 1 partly parsed · 1 file-only · 2 unresolved references",
	);
	await line.press("Enter");
	const roots = coverage.getByRole("listitem");
	await expect(roots.nth(0)).toContainText("1 changed file · 1 parsed · 2 unresolved references");
	await expect(roots.nth(1)).toContainText("2 changed files · 1 partly parsed · 1 file-only");
	await at(page, "overview", `?file=${file?.fileId}&scope=file`);
	await expect(details(page)).toContainText("Parsed · 2 unresolved references");
});

/** Runs in the page. It takes away every canvas, so the map has nothing to draw on. */
const noCanvas = () => {
	HTMLCanvasElement.prototype.getContext = () => null;
};

test("control run: a whole review from Tree, with no map", async ({ page, browser }) => {
	const moved = filler("moved");
	const repository = checkout(
		{
			...describedFiles,
			"src/run.ts": runner(1),
			"src/removed.ts": "removed\n",
			"src/old.ts": moved,
			"assets/logo.bin": Buffer.from([0, 1, 2]),
			".mergemap/behavior/jobs.md": sectionsOf({ Starts: "[Starts](/src/run.ts#start) once." }),
		},
		({ git }) => {
			git("rm", "--quiet", "src/removed.ts");
			git("mv", "src/old.ts", "src/new.ts");
			return {
				"src/run.ts": runner(2),
				"src/added.ts": "added\n",
				"src/new.ts": `${moved}// more\n`,
				"assets/logo.bin": Buffer.from([0, 1, 3]),
				".mergemap/behavior/jobs.md": sectionsOf({ Starts: "[Starts](/src/run.ts#start) twice." }),
			};
		},
	);
	const listed = rawDiff(repository);
	await page.addInitScript(noCanvas);
	const first = start(repository);
	const manifest = await open(page, await first.link());

	await expect(map(page).getByRole("status")).toHaveText(
		"The map can't be drawn here. Use Tree to reach every changed file.",
	);
	await expect(page.locator("canvas")).toHaveCount(0);
	await map(page).getByRole("button").click();
	const rows = treeRows(page);
	await expect(rows).toHaveCount(listed.length);
	const progress = page.locator(".review-progress");
	const total = listed.length;
	const reasons = new Map([
		["assets/logo.bin", "This file is binary."],
		[".mergemap/behavior/jobs.md", "No adapter reads this file."],
	]);
	expect(await readTree(page, manifest.files, (path) => reasons.get(path))).toEqual(listed);
	await rows.and(page.getByRole("treeitem", { name: "logo.bin" })).click();
	await expect(code(page)).toContainText("This is a binary file.");
	const run = fileIn(manifest, "src/run.ts");
	await rows.and(page.locator(`[data-file="${run}"]`)).click();
	await code(page).locator("tr[data-line]").last().scrollIntoViewIfNeeded();
	await expect(progress).toContainText(`0 of ${total}`);

	await scope(page, "Jobs");
	await section(page, "Starts").getByRole("button", { name: "run.ts, old lines 1 to 3" }).click();
	await expect(code(page).locator("tr[data-cited]").nth(1)).toContainText("return 1;");
	await section(page, "Starts").getByRole("button", { name: "run.ts, lines 1 to 3" }).click();
	await expect(code(page).locator("tr[data-cited]").nth(1)).toContainText("return 2;");
	await expect(progress).toContainText(`0 of ${total}`);

	await button(page, "Comment on line 2").click();
	await page.getByRole("textbox", { name: "Comment on line 2" }).fill("Why twice?");
	await button(page, "Add comment").click();
	await button(page, "Comment on line 3").click();
	await page.getByRole("textbox", { name: "Comment on line 3" }).fill("Not done yet");
	await expect(page.getByText("Saved on this machine", { exact: true })).toBeVisible();
	await page.reload();
	const belowLine = code(page)
		.locator('tr[data-line~="new-2"]')
		.locator("xpath=following-sibling::tr[1]");
	await expect(belowLine.locator("[data-comment]")).toContainText("Why twice?");
	await button(page, "Continue your draft on line 3").click();
	await expect(page.getByRole("textbox", { name: "Comment on line 3" })).toHaveValue(
		"Not done yet",
	);
	await expect(progress).toContainText(`0 of ${total}`);

	// It marks this file, and opens the next one.
	await button(page, "Mark & next").click();
	await expect(progress).toContainText(`1 of ${total}`);
	await button(page, "Reviewed").click();
	await expect(progress).toContainText(`2 of ${total}`);
	await page.reload();
	await expect(progress).toContainText(`2 of ${total}`);

	await button(page, "Finish review").click();
	const dialog = page.getByRole("dialog");
	await dialog.getByLabel("Approve").check();
	const standing = page.getByText(/^Approved at/);
	await expect(standing).toHaveCount(0);
	await dialog.getByRole("button", { name: "Save decision" }).click();
	await expect(dialog).toBeHidden();
	await expect(standing).toContainText(repository.head.slice(0, 7));
	await page.reload();
	await expect(standing).toBeVisible();
	await first.ended("SIGINT");

	const context = await browser.newContext();
	await context.addInitScript(noCanvas);
	const later = await context.newPage();
	await open(later, await start(repository).link());
	await expect(later.getByText(/^Approved at/)).toContainText(repository.head.slice(0, 7));
	await expect(later.locator(".review-progress")).toContainText(`2 of ${total}`);
	await context.close();
});

/** A later commit of the branch, which the next run of the command finds. */
function pushOn(repository: Checkout, files: Files): string {
	const head = commit(repository, files);
	repository.git("push", "--quiet", "origin", "feature");
	return head;
}
/** Ends a run, and opens the review as the next one has it. */
async function runAgain(page: Page, repository: Checkout, running: RunningCommand) {
	await running.ended("SIGINT");
	return openRun(page, repository);
}
async function openRun(page: Page, repository: Checkout) {
	const command = start(repository);
	return { command, manifest: await open(page, await command.link()) };
}
const openFile = (page: Page, manifest: SnapshotManifest, path: string) =>
	at(page, "review-changes", `?file=${fileIn(manifest, path)}&view=tree`);
async function markFile(page: Page, manifest: SnapshotManifest, path: string): Promise<void> {
	await openFile(page, manifest, path);
	await button(page, "Reviewed").click();
	await expect(button(page, "Reviewed")).toHaveAttribute("aria-pressed", "true");
}
const openComparison = (page: Page) => page.getByRole("region", { name: "Open comparison" });
const reopenedNote = (page: Page) => code(page).locator(".diff-reopened");
const shortOf = (commitId: string) => commitId.slice(0, 7);
/** Opens the list of earlier work, which the strip sums up. */
async function openEarlier(page: Page, summary: string) {
	const toggle = openComparison(page).getByRole("button", { name: summary, exact: true });
	await toggle.click();
	await expect(toggle).toHaveAttribute("aria-expanded", "true");
	return openComparison(page).locator(".earlier-row");
}
const changedSince = "Its change is different from the one you reviewed.";

test("earlier: C1 after a push, the file it changed says why it's open again, and the other doesn't", async ({
	page,
}) => {
	const repository = checkout({ "src/a.ts": "a\n", "src/b.ts": "b\n" }, () => ({
		"src/a.ts": "a one\n",
		"src/b.ts": "b one\n",
	}));
	const { command, manifest } = await openRun(page, repository);
	await expect(openComparison(page).getByRole("button")).toHaveCount(0);
	await markFile(page, manifest, "src/a.ts");
	await markFile(page, manifest, "src/b.ts");
	pushOn(repository, { "src/a.ts": "a two\n" });

	const { manifest: later } = await runAgain(page, repository, command);
	const rows = await openEarlier(page, "1 file reopened");
	await expect(rows).toHaveCount(1);
	await expect(rows).toContainText(changedSince);
	await expect(rows).toContainText(`Reviewed on ${shortOf(repository.head)}`);
	await rows.getByRole("link", { name: "src/a.ts" }).click();
	await expect(line(page, "a two")).toBeVisible();
	const note = `You reviewed this file on ${shortOf(repository.head)}. ${changedSince}`;
	await expect(reopenedNote(page)).toHaveText(note);

	await openFile(page, later, "src/b.ts");
	await expect(line(page, "b one")).toBeVisible();
	await expect(openComparison(page).getByRole("button")).toHaveText("1 file reopened");
	await expect(reopenedNote(page)).toHaveCount(0);
	await expect(button(page, "Reviewed")).toHaveAttribute("aria-pressed", "true");
});

test("earlier: C1 after two pushes with no review between them, the reason is about the reviewed commit", async ({
	page,
}) => {
	const repository = checkout({ "src/a.ts": "a\n", "src/b.ts": "b\n" }, () => ({
		"src/a.ts": "a one\n",
		"src/b.ts": "b one\n",
	}));
	const first = await openRun(page, repository);
	await markFile(page, first.manifest, "src/a.ts");
	await markFile(page, first.manifest, "src/b.ts");
	pushOn(repository, { "src/a.ts": "a two\n" });
	const second = await runAgain(page, repository, first.command);
	pushOn(repository, { "src/c.ts": "c\n" });
	await runAgain(page, repository, second.command);

	const rows = await openEarlier(page, "1 file reopened");
	await expect(rows).toHaveCount(1);
	await expect(rows.getByRole("link")).toHaveText("src/a.ts");
	await expect(rows).toContainText(changedSince);
	await expect(rows).toContainText(`Reviewed on ${shortOf(repository.head)}`);
});

const before = { "src/a.ts": twentyLines("a"), "src/other.ts": "other\n" };
const edited = twentyLines("a").replace("a 3", "a three");
for (const { name, change, next, path, reason } of [
	{
		name: "a changed file",
		change: () => ({ "src/a.ts": edited }),
		next: () => ({ "src/a.ts": edited.replace("a 9", "a nine") }),
		path: ["src/a.ts", "src/a.ts"],
		reason: changedSince,
	},
	{
		name: "a renamed file, under its new name",
		change: () => ({ "src/a.ts": edited }),
		next: ({ git }: TestRepository) => {
			git("mv", "src/a.ts", "src/b.ts");
			return {};
		},
		path: ["src/a.ts", "src/b.ts"],
		reason: "It has another name now. You reviewed it as src/a.ts.",
	},
	{
		name: "a file that the pull request added and renamed",
		change: () => ({ "src/new.ts": twentyLines("new") }),
		next: ({ git }: TestRepository) => {
			git("mv", "src/new.ts", "src/newer.ts");
			return {};
		},
		path: ["src/new.ts", "src/newer.ts"],
		reason: "It has another name now. You reviewed it as src/new.ts.",
	},
] as const) {
	test(`earlier: C3 once it's marked again, nothing asks for ${name}`, async ({ page }) => {
		const repository = checkout(before, change);
		const { command, manifest } = await openRun(page, repository);
		await markFile(page, manifest, path[0]);
		pushOn(repository, next(repository));
		const { manifest: later } = await runAgain(page, repository, command);
		await openFile(page, later, path[1]);
		await expect(reopenedNote(page)).toContainText(reason);
		await expect(openComparison(page).getByRole("button")).toHaveText("1 file reopened");

		await button(page, "Reviewed").click();
		await expect(reopenedNote(page)).toHaveCount(0);
		await expect(openComparison(page).getByRole("button")).toHaveCount(0);
		const answered = page.waitForResponse(/\/earlier$/);
		await page.reload();
		await answered;
		await expect(button(page, "Reviewed")).toHaveAttribute("aria-pressed", "true");
		await expect(reopenedNote(page)).toHaveCount(0);
		await expect(openComparison(page).getByRole("button")).toHaveCount(0);
	});
}

/** Comments on a line of a new file, pushes another text of it, and opens that. */
async function commentedOn(page: Page, [text, later]: [string, string], number: number) {
	const repository = checkout({ "src/other.ts": "other\n" }, () => ({ "src/a.ts": text }));
	const { command, manifest } = await openRun(page, repository);
	await openFile(page, manifest, "src/a.ts");
	await button(page, `Comment on line ${number}`).click();
	await page.getByRole("textbox", { name: `Comment on line ${number}` }).fill("Why this?");
	await button(page, "Add comment").click();
	await expect(code(page).locator("[data-comment]")).toContainText("Why this?");
	pushOn(repository, { "src/a.ts": later });
	const { manifest: now } = await runAgain(page, repository, command);
	await openFile(page, now, "src/a.ts");
	const note = code(page).locator(".comment-note").filter({ hasText: "Why this?" });
	await expect(note).toHaveCount(1);
	await expect(note).toContainText(`from ${shortOf(repository.head)}`);
	await expect(note.getByRole("button", { name: "Remove" })).toHaveCount(0);
	return { repository, note };
}
/** The line that a comment stands under. */
const lineAbove = (note: ReturnType<Page["locator"]>) =>
	note.locator("xpath=ancestor::tr[1]/preceding-sibling::tr[@data-line][1]");

test("earlier: C4 a comment whose line moved shows on that line, with the commit it was made on", async ({
	page,
}) => {
	const text = twentyLines("a");
	const { note } = await commentedOn(page, [text, `one\ntwo\n${text}`], 6);
	await expect(lineAbove(note)).toHaveAttribute("data-line", "new-8");
	await expect(lineAbove(note)).toContainText("a 5");
	await expect(note).not.toContainText("Outdated");
	await expect(openComparison(page).getByRole("button")).toHaveCount(0);
});

for (const { name, texts, number, original } of [
	{
		name: "was deleted",
		texts: [twentyLines("a"), twentyLines("a").replace("a 5\n", "")],
		number: 6,
		original: "a 5",
	},
	{
		name: "fits two places of the old text",
		texts: ["step();\n".repeat(20), "step();\n".repeat(19)],
		number: 10,
		original: "step();",
	},
] satisfies Array<{ name: string; texts: [string, string]; number: number; original: string }>) {
	test(`earlier: C4 a comment whose line ${name} is outdated, and keeps its code`, async ({
		page,
	}) => {
		const { repository, note } = await commentedOn(page, texts, number);
		await expect(note).toContainText("Outdated");
		await expect(note).toContainText(`line ${number}`);
		await expect(note.locator(".original-code td").first()).toHaveText(String(number));
		await expect(note.locator(".original-code .code-text")).toHaveText(original);
		// Above the diff, and under no line of it.
		await expect(code(page).locator("tr .comment-note")).toHaveCount(0);

		const row = await openEarlier(page, "1 outdated comment");
		await expect(row).toContainText(`src/a.ts, line ${number}`);
		await expect(row).toContainText("Why this?");
		await expect(row.locator(".original-code .code-text")).toHaveText(original);
		await expect(row).toContainText(`Written on ${shortOf(repository.head)}.`);
	});
}

const findingDetail = (page: Page) => page.getByRole("region", { name: "Finding", exact: true });

test("earlier: C6 a finding that the latest comparison lacks opens on the commit it was found on", async ({
	page,
}) => {
	const repository = citingChange();
	const { command } = await openRun(page, repository);
	const head = pushOn(repository, { "src/run.ts": runner(2, "// one\n// two\n") + dropped });
	await runAgain(page, repository, command);
	await at(page, "findings");
	await expect(page.getByText("The latest comparison has no findings.")).toBeVisible();
	const group = page.getByRole("region", { name: "From earlier commits" });
	await expect(group.getByRole("listitem")).toHaveCount(1);
	await expect(group).toContainText("cites `drop`");
	await expect(group).toContainText(
		`Found on ${shortOf(repository.head)}. The latest comparison doesn't have it.`,
	);
	await expect(group.getByRole("button")).toHaveCount(0);

	await group.getByRole("link", { name: `Open it on ${shortOf(repository.head)}` }).click();
	await expect(openComparison(page).locator("#open-comparison")).toHaveText(
		`Earlier comparison from ${shortOf(repository.base)} to ${shortOf(repository.head)}`,
	);
	await expect(findingDetail(page)).toContainText("cites `drop`");
	await findingDetail(page).getByRole("link", { name: "run.ts, old lines 47 to 49" }).click();
	const cited = code(page).locator("tr[data-cited]");
	await expect(cited).toHaveCount(3);
	await expect(cited.nth(1)).toContainText("return 9;");
	await expect(page.locator("header.top code").last()).not.toHaveText(shortOf(head));
});

test("earlier: C8 a decision on an earlier commit is named, and asked for again", async ({
	page,
}) => {
	const repository = oneChange();
	const { command } = await openRun(page, repository);
	const decide = async (kind: string) => {
		await button(page, "Finish review").click();
		await page.getByRole("dialog").getByRole("radio", { name: kind }).check();
		await page.getByRole("dialog").getByRole("textbox").fill("Read.");
		await button(page, "Save decision").click();
		await expect(page.getByRole("dialog")).toBeHidden();
	};
	await decide("Approve");
	await expect(page.getByText(/^Approved at/)).toBeVisible();
	const head = pushOn(repository, { "src/a.ts": "one\n2, later\nthree\n" });
	await runAgain(page, repository, command);

	const asks = `You approved ${shortOf(repository.head)}. Decide again on ${shortOf(head)}.`;
	await expect(page.locator(".review-decision")).toHaveText(asks);
	await expect(page.getByText(/^Approved at/)).toHaveCount(0);
	await at(page, "overview");
	await expect(page.locator(".overview")).toContainText(asks);
	await expect(page.locator(".overview")).not.toContainText("Approved at");

	await at(page, "review-changes");
	await decide("Comment");
	await expect(page.locator(".review-decision")).toContainText("Commented at");
	await expect(page.getByText("Decide again")).toHaveCount(0);
});

test("earlier: C9 an earlier comparison leads to a file's new name in the latest one", async ({
	page,
}) => {
	const repository = checkout(before, () => ({ "src/a.ts": edited }));
	const { command, manifest } = await openRun(page, repository);
	repository.git("mv", "src/a.ts", "src/b.ts");
	pushOn(repository, { "src/b.ts": edited.replace("a 9", "a nine") });
	await runAgain(page, repository, command);
	await openComparison(page).getByRole("link", { name: "Previous comparison" }).click();
	await expect(openComparison(page)).toContainText("This comparison is read-only.");
	await at(
		page,
		"review-changes",
		`?comparison=${manifest.comparison.id}&file=${fileIn(manifest, "src/a.ts")}&view=tree`,
	);
	await expect(code(page).locator(".diff-path")).toHaveAttribute("title", "src/a.ts");
	await openComparison(page)
		.getByRole("link", { name: "Open this file in the latest comparison" })
		.click();
	await expect(code(page).locator(".diff-path")).toHaveAttribute("title", "src/b.ts");
	await expect(line(page, "a nine")).toBeVisible();
});

test("earlier: C11 a comment typed before the review moved on is there, whole, on the later comparison", async ({
	page,
}) => {
	const repository = oneChange();
	const { manifest } = await openRun(page, repository);
	await openFile(page, manifest, "src/a.ts");
	await button(page, "Comment on line 2").click();
	const editor = page.getByRole("textbox", { name: "Comment on line 2" });
	await editor.fill("Why 2?");
	await expect(page.getByText("Saved on this machine", { exact: true })).toBeVisible();

	pushOn(repository, { "src/a.ts": "one\n2, later\nthree\n" });
	await start(repository).link();
	const whole = "Why 2?\n\nIt was two before, and “three” still follows it.";
	await editor.fill(whole);
	await button(page, "Add comment").click();
	await page.getByRole("link", { name: "Open it as it is now" }).click();
	await expect(openComparison(page).locator("#open-comparison")).toContainText("Latest comparison");

	await button(page, "Earlier drafts: 1").click();
	const dialog = page.getByRole("dialog", { name: "Earlier drafts" });
	await expect(dialog.getByRole("listitem")).toHaveCount(1);
	await expect(dialog.getByRole("heading", { level: 3 })).toHaveText(
		"Draft on a.ts, line 2, on an earlier revision",
	);
	await expect(dialog.locator(".row-text")).toHaveText(whole, { useInnerText: true });
	await dialog.getByRole("button", { name: "Discard" }).click();
	await expect(dialog).toContainText("No earlier draft is left.");
	await expect(dialog.getByRole("status")).toBeFocused();
	await page.reload();
	await expect(page.locator(".review-columns")).toBeVisible();
	await expect(page.getByRole("button", { name: /^Earlier drafts/ })).toHaveCount(0);
});

test("earlier: C16 a finding resolved before is open, and says where until it's resolved again", async ({
	page,
}) => {
	const repository = citingChange();
	const { command } = await openRun(page, repository);
	const status = findingDetail(page).getByRole("definition").nth(1);
	const choose = () => page.getByRole("button", { name: /cites `drop`/ }).click();
	await at(page, "findings");
	await choose();
	await button(page, "Resolve finding").click();
	await expect(status).toHaveText("Resolved");
	pushOn(repository, { "src/added.ts": "added();\n" });
	await runAgain(page, repository, command);

	await at(page, "findings");
	const note = `You resolved this on ${shortOf(repository.head)}. Resolve it again if that still holds.`;
	const list = page.locator(".findings").getByRole("list").first();
	await expect(list).toContainText(note);
	await choose();
	await expect(status).toHaveText("Open");
	await expect(findingDetail(page)).toContainText(note);
	await button(page, "Resolve finding").click();
	await expect(status).toHaveText("Resolved");
	await expect(page.getByText(note)).toHaveCount(0);
	const answered = page.waitForResponse(/\/earlier$/);
	await page.reload();
	await answered;
	await expect(status).toHaveText("Resolved");
	await expect(page.getByText(note)).toHaveCount(0);
});
