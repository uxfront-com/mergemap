import { readFileSync } from "node:fs";

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { madeUpCommand } from "../../apps/web/app/review/live-support";
import type { ProviderCheck, ReviewAnswer } from "../../packages/api/src";
import { blobs, files, madeUpReview, pushedOn } from "../../packages/api/src/made-up-review";
import type {
	CheckRun,
	Evidence,
	FileChange,
	FilePatch,
	Pattern,
	ReviewAction,
	SnapshotManifest,
} from "../../packages/contracts/src";
import { filePatch, patchDigest, standIns } from "../../packages/review/src";
import { gitBlobId } from "../fixtures/digest";
import { tabTo } from "./keyboard";

// The built app on a review that had more than one comparison, which a made-up command in the
// test's own process serves. The comparisons are `cmp_1` and, after a push, `cmp_2`.

const [first, second] = ["c".repeat(40), "d".repeat(40)];
const phone = { width: 390, height: 844 };
const changes = "/reviews/rev_1/review-changes";

type Command = Awaited<ReturnType<typeof madeUpCommand>>;
type Made = Awaited<ReturnType<typeof madeUpReview>>;

/** The same file with its counts, as a real snapshot has them. */
const counted = (file: FileChange, added: number, removed: number): FileChange => ({
	...file,
	changedLines: { added, removed },
});

/** A manifest whose changed file has its counts. */
const withCounts = (manifest: SnapshotManifest, added: number, removed: number) => ({
	...manifest,
	files: manifest.files.map((file) =>
		file.fileId === files.changed ? counted(file, added, removed) : file,
	),
});

/** The made-up review before its push, and its manifest after it. */
async function reviewed(): Promise<{ made: Made; after: SnapshotManifest }> {
	const made = await madeUpReview();
	const after = await pushedOn(made);
	made.manifest = withCounts(made.manifest, 2, 1);
	return { made, after: withCounts(after, 3, 2) };
}

/** Does something on the review's latest comparison, as the viewer. */
async function act(command: Command, snapshotId: string, action: ReviewAction): Promise<void> {
	const answer = await command.fetchAs("user_1")("/api/v1/reviews/rev_1/events", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ operationId: crypto.randomUUID(), snapshotId, action }),
	});
	expect(answer.ok).toBe(true);
}
const decision: ReviewAction = { kind: "decide", decision: "comment", body: "Good so far." };

/** Makes the later manifest the latest one, with the saved diffs that go with it. */
async function push(command: Command, made: Made, after: SnapshotManifest): Promise<void> {
	const text = async (blob: string) => made.texts[blob];
	const own = after.files.filter(({ patch }) => patch === "complete");
	const patches = await Promise.all(
		own.map((file) => filePatch(file, after.comparison.id, { text })),
	);
	made.patches.splice(0, made.patches.length, ...patches);
	command.host.move("rev_1", after);
}

/**
 * Serves the page and the command.
 *
 * @param change Changes the answers of a review on their way.
 * @param instead Answers a read in place of the command, or holds it back.
 */
async function serve(
	page: Page,
	command: Command,
	change: (answer: ReviewAnswer) => ReviewAnswer = (answer) => answer,
	instead: (path: string) => Promise<FilePatch> | "held" | undefined = () => undefined,
): Promise<void> {
	await page.route("**/*", async (route) => {
		const request = route.request();
		const { pathname, search } = new URL(request.url());
		if (request.isNavigationRequest()) {
			const response = await route.fetch();
			const body = (await response.text()).replace('content="recorded"', 'content="local"');
			return route.fulfill({ response, body });
		}
		if (!pathname.startsWith("/api/")) {
			return route.continue();
		}
		const other = instead(pathname);
		if (other === "held") {
			return;
		}
		if (other !== undefined) {
			return route.fulfill({ json: await other });
		}
		const got = await command.fetchAs("user_1")(`${pathname}${search}`, {
			method: request.method(),
			headers: { "content-type": request.headers()["content-type"] ?? "" },
			body: request.postData() ?? undefined,
		});
		const isReview = got.ok && pathname === "/api/v1/reviews/rev_1";
		const body = isReview ? JSON.stringify(change(await got.json())) : await got.text();
		return route
			.fulfill({ status: got.status, contentType: "application/json", body })
			.catch(() => {});
	});
}

/** A review that its user decided on at `cmp_1`, and that moved on to `cmp_2` since. */
async function moved(page: Page, change?: Parameters<typeof serve>[2]) {
	const { made, after } = await reviewed();
	const command = await madeUpCommand(made);
	await act(command, "snap_1", decision);
	await push(command, made, after);
	await serve(page, command, change);
	return { command, made, after };
}

/** A file that only got another name. */
const renamedFrom = (file: FileChange): FileChange => ({
	...file,
	fileId: "file_moved",
	oldPath: "src/old-name.ts",
	newPath: "src/new-name.ts",
	newBlob: file.oldBlob,
	status: "renamed",
});
/** The diff that a path asks for, when it's of one of these files, which the host doesn't have. */
function patchIn({ texts }: Made, own: Array<FileChange>, path: string) {
	const file = own.find(({ fileId }) => path.endsWith(`/files/${fileId}/patch`));
	return file && filePatch(file, "cmp_1_to_cmp_2", { text: async (blob) => texts[blob] });
}

const strip = (page: Page) => page.getByRole("region", { name: "Open comparison" });
const named = (page: Page) => strip(page).locator("#open-comparison");
const link = (page: Page, name: string) => strip(page).getByRole("link", { name, exact: true });
const [toLatest, toPrevious, toSince] = [
	"Latest comparison",
	"Previous comparison",
	"Changes since your review",
];
const inLatest = "Open this file in the latest comparison";
const code = (page: Page) => page.getByRole("region", { name: "Code diff" });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const listed = (page: Page) =>
	page
		.locator(".navigator [data-file]")
		.evaluateAll((rows) => rows.map((row) => row.getAttribute("data-file")));
const openTree = (page: Page) =>
	page.locator(".navigator").getByRole("button", { name: "Tree", exact: true });
const fileRow = (page: Page, fileId: string) => page.locator(`.navigator [data-file="${fileId}"]`);
const short = (commit: string) => commit.slice(0, 7);

async function expectOpen(page: Page, title: string, base: string, head: string): Promise<void> {
	await expect(named(page)).toHaveText(`${title} from ${short(base)} to ${short(head)}`);
}
const base = "b".repeat(40);

test("comparisons: C1 each opens its own files, diffs and line counts", async ({ page }) => {
	await moved(page);
	await page.goto(`${changes}?view=tree&file=${files.changed}`);
	await expectOpen(page, "Latest comparison", base, second);
	await expect(code(page)).toContainText("limit = 2");
	await expect(code(page).locator(".diff-totals")).toHaveText("+3 −2");
	expect(await listed(page)).toEqual([files.changed, files.lost]);

	await link(page, toPrevious).click();
	await expectOpen(page, "Earlier comparison", base, first);
	await openTree(page).click();
	await expect.poll(() => listed(page)).toHaveLength(3);
	await fileRow(page, files.changed).click();
	await expect(code(page)).toContainText("retries = 3");
	await expect(code(page)).not.toContainText("limit = 2");
	await expect(code(page).locator(".diff-totals")).toHaveText("+2 −1");

	await link(page, toLatest).click();
	await expectOpen(page, "Latest comparison", base, second);
	await openTree(page).click();
	await expect.poll(() => listed(page)).toHaveLength(2);
});

test("comparisons: C2 the changes since a review list what differs between the two heads", async ({
	page,
}) => {
	const { made, after } = await reviewed();
	const [changed, binary, lost] = made.manifest.files as [FileChange, FileChange, FileChange];
	const own = (fileId: string, path: string): FileChange => ({
		...lost,
		fileId,
		oldPath: null,
		oldBlob: null,
		oldMode: null,
		newPath: path,
		status: "added",
	});
	// At the review there were a file that's gone since and one that stays as it was.
	made.manifest.files = [changed, binary, lost, own("file_gone", "src/gone.ts")];
	after.files = [
		...after.files.slice(0, 1),
		{ ...binary, newBlob: blobs.lostNew },
		lost,
		own("file_new", "src/new.ts"),
	];
	const command = await madeUpCommand(made);
	await act(command, "snap_1", decision);
	await push(command, made, after);
	const renamed = renamedFrom(lost);
	// The host in memory pairs no rename, so the service's own answer is made to have one.
	await serve(
		page,
		command,
		(answer) =>
			answer.history?.opened.since === undefined
				? answer
				: {
						...answer,
						manifest: { ...answer.manifest, files: [...answer.manifest.files, renamed] },
					},
		(path) => patchIn(made, [renamed], path),
	);
	await page.goto(changes);
	await link(page, toSince).click();
	await expectOpen(page, "Changes since your review", first, second);
	await expect(page).toHaveURL(/view=tree/);
	await expect.poll(() => listed(page)).toHaveLength(5);
	expect(new Set(await listed(page))).toEqual(
		new Set([files.changed, files.binary, "file_gone", "file_new", "file_moved"]),
	);
	for (const [fileId, text] of [
		[files.changed, "limit = 2"],
		[files.binary, "This is a binary file."],
		["file_gone", "This file was deleted."],
		["file_new", "lost = 2"],
		["file_moved", "src/old-name.ts"],
	] as const) {
		await fileRow(page, fileId).click();
		await expect(code(page)).toContainText(text);
	}
});

test("comparisons: C3 the page says why there's no earlier comparison, review or snapshot", async ({
	page,
}) => {
	const { made, after } = await reviewed();
	const command = await madeUpCommand(made);
	await serve(page, command);
	await page.goto(changes);
	await expect(strip(page)).toContainText("This is the review's first comparison.");
	await expect(strip(page).getByRole("link")).toHaveCount(0);
	// With nothing to open it stays one line, since most reviews have one comparison.
	const title = await named(page).boundingBox();
	expect((await strip(page).boundingBox())?.height).toBeLessThan(2 * (title?.height ?? 0));

	await push(command, made, after);
	await page.goto("/reviews/rev_1");
	await expect(strip(page)).toContainText(
		"You haven't reviewed an earlier comparison, so there's nothing to compare with.",
	);
	await expect(strip(page).getByRole("link")).toHaveText([toPrevious]);

	command.host.lose("rev_1", "snap_1");
	await page.reload();
	await expect(strip(page)).toContainText("The earlier comparison ccccccc can't be read any more.");
	await expect(strip(page).getByRole("link")).toHaveCount(0);

	// Its address shows no empty diff either.
	await page.goto(`${changes}?comparison=cmp_1`);
	await expect(page.getByRole("alert")).toBeVisible();
	await expect(page.locator(".review-changes")).toHaveCount(0);
	await page.getByRole("link", { name: "Open it as it is now" }).click();
	await expectOpen(page, "Latest comparison", base, second);
});

test("comparisons: C3 a comparison that can't be read still serves for the changes since it", async ({
	page,
}) => {
	const { command } = await moved(page);
	command.host.lose("rev_1", "snap_1");
	await page.goto(changes);
	await expect(strip(page)).toContainText("The earlier comparison ccccccc can't be read any more.");
	await link(page, toSince).click();
	await expectOpen(page, "Changes since your review", first, second);
	await expect.poll(() => listed(page)).toContain(files.changed);
});

test("comparisons: C3 no part of the changes since a review reads as if nothing was found", async ({
	page,
}) => {
	await moved(page);
	await page.goto("/reviews/rev_1/findings");
	await expect(page.locator(".findings")).toBeVisible();
	await link(page, toSince).click();
	await expect(page).toHaveURL(/review-changes/);
	await expect(page.locator(".review-bar")).toContainText("2 changed files");
	await fileRow(page, files.changed).click();
	await expect(page.locator(".behavior")).toHaveText(
		"Descriptions are compared in the latest comparison, and not here.",
	);
	const tab = (name: string) =>
		page.getByRole("navigation", { name: "Review" }).getByRole("link", { name }).click();
	for (const name of ["Findings", "Checks", "Activity"]) {
		await tab(name);
		await expect(page.getByRole("main")).toContainText(
			"Findings, checks and activity belong to the latest comparison, and not to the changes that are open here.",
		);
		await expect(page.getByRole("main")).not.toContainText(/no findings|No check|Nothing has/);
	}
	await tab("Overview");
	await expect(page.locator(".overview-counts")).not.toContainText("finding");
	await expect(page.locator(".overview")).not.toContainText(/No findings|No description change/);
	await expect(page.locator(".overview-next")).toHaveCount(0);
	// The latest keeps the tab, and has what this one lacked.
	await tab("Findings");
	await link(page, toLatest).click();
	await expect(page).toHaveURL(/\/findings\?comparison=cmp_2/);
	await expect(page.locator(".findings")).toBeVisible();
});

test("comparisons: Plan of an earlier comparison lists its files, and asks for no review", async ({
	page,
}) => {
	await moved(page);
	await page.goto(`${changes}?comparison=cmp_1&view=plan`);
	await expectOpen(page, "Earlier comparison", base, first);
	await expect(page.locator(".navigator")).toContainText(
		"No route is known in this comparison, so all 3 files are listed here, by owner.",
	);
	expect(await listed(page)).toHaveLength(3);
});

test("comparisons: C4 a reload keeps the open comparison, and Back returns to the one before", async ({
	page,
}) => {
	await moved(page);
	await page.goto(`${changes}?view=tree&file=${files.changed}`);
	await expect(code(page)).toContainText("limit = 2");
	for (const [name, title, from, head, query] of [
		[toPrevious, "Earlier comparison", base, first, /comparison=cmp_1$/],
		[
			toSince,
			"Changes since your review",
			first,
			second,
			/comparison=cmp_2&since=cmp_1&view=tree$/,
		],
	] as const) {
		await link(page, name).click();
		await expectOpen(page, title, from, head);
		await expect(page).toHaveURL(query);
		await expect(page.getByText("No file is open.")).toBeVisible();
		await page.reload();
		await expectOpen(page, title, from, head);
		await expect(page).toHaveURL(query);
		await page.goBack();
		await expectOpen(page, "Latest comparison", base, second);
		// The file and the view come back with the address they belong to.
		await expect(code(page)).toContainText("limit = 2");
		await expect(page).toHaveURL(new RegExp(`file=${files.changed}&view=tree$`));
	}
});

/** Everything that is saved of the review, at each comparison it had. */
async function savedWork({ host, drafts }: Command) {
	const held = await Promise.all(
		["cmp_1", "cmp_2"].map((comparisonId) =>
			host.review({ id: "user_1" }, "rev_1", { comparisonId }),
		),
	);
	return JSON.stringify({
		work: held.map((review) => ({ marks: review?.marks, events: review?.events })),
		drafts: drafts(),
	});
}
const mark = (fileId: string): ReviewAction => ({
	kind: "mark-file",
	fileId,
	contextDigest: `sha256:${"0".repeat(64)}`,
});

test("comparisons: C5 a move changes no saved work, and nothing can be written but on the latest", async ({
	page,
}) => {
	const { made, after } = await reviewed();
	const command = await madeUpCommand(made);
	await serve(page, command);
	await act(command, "snap_1", mark(files.changed));
	await act(command, "snap_1", {
		kind: "add-comment",
		commentId: "comment_1",
		body: "Why 3?",
		anchor: {
			comparisonId: "cmp_1",
			fileId: files.changed,
			blob: blobs.changedNew,
			state: "current",
			target: { kind: "file" },
		},
	});
	await act(command, "snap_1", decision);
	await push(command, made, after);
	await act(command, "snap_2", mark(files.lost));
	const before = await savedWork(command);
	command.received.length = 0;

	await page.goto(changes);
	await expect(button(page, "Mark & next")).toBeVisible();
	await link(page, toPrevious).click();
	await openTree(page).click();
	await fileRow(page, files.changed).click();
	// What was done here still shows.
	await expect(page.locator(".comment-note")).toContainText("Why 3?");
	await expect(code(page).locator(".diff-reviewed")).toHaveText("Reviewed");
	await expect(page.locator(".review-bar")).toContainText("1 of 3 reviewed");
	await expect(page.locator(".review-decision")).toContainText("Commented at ccccccc");
	const writes = page
		.getByRole("main")
		.getByRole("button", { name: /^(Mark|Comment|Continue|Reviewed$|Remove|Finish|Update|Undo)/ });
	await expect(writes).toHaveCount(0);

	const tab = (name: string) =>
		page.getByRole("navigation", { name: "Review" }).getByRole("link", { name }).click();
	await tab("Overview");
	await expect(page.locator(".overview-next")).toContainText("1 of 3 files reviewed");
	await expect(page.getByRole("link", { name: "Review next file" })).toHaveCount(0);
	await expect(page.getByRole("link", { name: "Open this file", exact: true })).toBeVisible();
	await expect(writes).toHaveCount(0);
	await tab("Findings");
	await page.getByRole("button", { name: /cites `retries`/ }).click();
	await expect(page.getByRole("region", { name: "Finding", exact: true })).toContainText("Open");
	await expect(page.getByRole("button", { name: /^(Resolve|Reopen)/ })).toHaveCount(0);

	await link(page, toSince).click();
	await fileRow(page, files.changed).click();
	await expect(code(page)).toContainText("limit = 2");
	await expect(writes).toHaveCount(0);

	await link(page, toLatest).click();
	await expect(button(page, "Mark & next")).toBeVisible();
	expect(await savedWork(command)).toBe(before);
	const written = command.received.filter(
		({ method, path }) => method !== "GET" && path !== "/api/local/milestones",
	);
	expect(written).toEqual([]);
});

test("comparisons: C5 a file's link opens it in the latest comparison, or the strip says why not", async ({
	page,
}) => {
	// In the latest comparison this file goes by another ID, as it does on the hosted service.
	const { made, after } = await reviewed();
	after.files = after.files.map((file) =>
		file.fileId === files.changed ? { ...file, fileId: "file_changed_later" } : file,
	);
	const command = await madeUpCommand(made);
	await act(command, "snap_1", decision);
	await push(command, made, after);
	await serve(page, command);
	await page.goto(`${changes}?comparison=cmp_1&view=tree`);
	await expect(strip(page)).toContainText("Work goes on the latest one.");
	await expect(link(page, inLatest)).toHaveCount(0);

	// The push put this one back as it was.
	await fileRow(page, files.binary).click();
	await expect(strip(page)).toContainText("The latest comparison lists no file under this path.");
	await expect(link(page, inLatest)).toHaveCount(0);

	await fileRow(page, files.changed).click();
	await link(page, inLatest).click();
	await expectOpen(page, "Latest comparison", base, second);
	await expect(page).toHaveURL(/comparison=cmp_2&file=file_changed_later$/);
	await expect(code(page)).toContainText("limit = 2");
	await expect(button(page, "Reviewed")).toBeVisible();
	await expect(link(page, inLatest)).toHaveCount(0);
	await expect(strip(page)).not.toContainText("lists no file");

	// Only the tab with the reader has an open file to go on with.
	await page.goto(`/reviews/rev_1/overview?comparison=cmp_1&file=${files.changed}`);
	await expect(strip(page)).toContainText("Work goes on the latest one.");
	await expect(link(page, inLatest)).toHaveCount(0);
});

test("comparisons: C5 Back from an open decision to an earlier comparison leaves no way to decide", async ({
	page,
}) => {
	await moved(page);
	await page.goto(`${changes}?comparison=cmp_1`);
	await link(page, toLatest).click();
	await expectOpen(page, "Latest comparison", base, second);
	await button(page, "Update decision").or(button(page, "Finish review")).click();
	await expect(page.getByRole("dialog")).toBeVisible();
	await page.goBack();
	await expectOpen(page, "Earlier comparison", base, first);
	await expect(page.getByRole("dialog")).toHaveCount(0);

	// Nor does the dialog come back by itself where a decision can be made.
	await link(page, toLatest).click();
	await expectOpen(page, "Latest comparison", base, second);
	await expect(button(page, "Mark & next")).toBeVisible();
	await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("comparisons: C5 a comparison whose files are all marked still opens its first file", async ({
	page,
}) => {
	const { made, after } = await reviewed();
	const command = await madeUpCommand(made);
	await serve(page, command);
	for (const { fileId } of made.manifest.files) {
		await act(command, "snap_1", mark(fileId));
	}
	await push(command, made, after);
	await page.goto(`${changes}?comparison=cmp_1`);
	await expect(page.locator(".review-bar")).toContainText("3 of 3 reviewed");
	await button(page, "Open the first file").click();
	await expect(code(page)).toBeVisible();
});

test("comparisons: C6 the provider check is the open comparison's, or there is none", async ({
	page,
}) => {
	const check: ProviderCheck = {
		kind: "incomplete",
		files: 9,
		added: 1,
		removed: 1,
		missing: 6,
	};
	const warning = page.getByText(/GitHub lists 6 changed paths that it lacks/);
	await moved(page, (answer) =>
		answer.manifest.comparison.id === "cmp_1" ? { ...answer, providerCheck: check } : answer,
	);
	await page.goto(changes);
	await expectOpen(page, "Latest comparison", base, second);
	await expect(warning).toHaveCount(0);
	await link(page, toPrevious).click();
	await expect(warning).toBeVisible();
	await link(page, toSince).click();
	await expectOpen(page, "Changes since your review", first, second);
	await expect(warning).toHaveCount(0);
});

test("comparisons: C17 with a newer head, every comparison and tab names it and the review's own", async ({
	page,
}) => {
	const { made, after } = await reviewed();
	const command = await madeUpCommand({ ...made, newerHead: "e".repeat(40) });
	await push(command, made, after);
	await act(command, after.snapshotId, decision);
	await serve(page, command);
	const note =
		"The pull request is now on eeeeeee. This review is of ddddddd. Run mergemap on eeeeeee to review it.";
	for (const path of [
		"/reviews/rev_1/overview",
		changes,
		`${changes}?comparison=cmp_1`,
		`${changes}?comparison=cmp_2&since=cmp_1`,
	]) {
		await page.goto(path);
		const notice = strip(page).locator(".comparison-notes > p").first();
		await expect(notice).toHaveText(note);
		// It stands out from the other notes, in the color of the strip's own title.
		const color = await named(page).evaluate((title) => getComputedStyle(title).color);
		await expect(notice).toHaveCSS("color", color);
		await expect(strip(page)).not.toContainText("Your review is on the latest commit.");
	}
});

const large: SnapshotManifest = JSON.parse(
	readFileSync(
		new URL("../../fixtures/scale/patterns/snapshot-manifest.json", import.meta.url),
		"utf8",
	),
);

const isPatch = (path: string) => path.endsWith("/patch");

test("comparisons: C7 on 340 files each move lists the files before a diff, and drops the last one's", async ({
	page,
}) => {
	const { made, after } = await reviewed();
	const at = (own: SnapshotManifest, later = false): SnapshotManifest => ({
		...large,
		schemaVersion: own.schemaVersion,
		snapshotId: own.snapshotId,
		comparison: own.comparison,
		evidenceIds: [],
		// Every file changed again, so the changes since the review are 340 files too.
		files: later
			? large.files.map((file, index) => ({
					...file,
					newBlob: index.toString(16).padStart(40, "e"),
				}))
			: large.files,
	});
	made.manifest = at(made.manifest);
	made.evidence = [];
	made.patches.length = 0;
	const command = await madeUpCommand(made);
	await act(command, "snap_1", decision);
	command.host.move("rev_1", at(after, true));
	const asked: Array<string> = [];
	const dropped: Array<string> = [];
	page.on("request", (request) => {
		if (isPatch(new URL(request.url()).pathname)) {
			asked.push(request.url());
		}
	});
	page.on("requestfailed", (request) => dropped.push(request.url()));
	await serve(page, command, undefined, (path) => (isPatch(path) ? "held" : undefined));

	const fileId = large.files[0]!.fileId;
	await page.goto(`${changes}?view=tree&file=${fileId}`);
	for (const name of [toPrevious, toSince, toLatest]) {
		await expect.poll(() => asked.length).toBeGreaterThan(0);
		const left = asked.splice(0);
		dropped.length = 0;
		await link(page, name).click();
		await expect(named(page)).toContainText(name === toPrevious ? "Earlier" : name);
		await expect.poll(() => left.filter((url) => !dropped.includes(url))).toEqual([]);
		// The list is whole while no diff was even asked for.
		if (name !== toSince) {
			await openTree(page).click();
		}
		await expect.poll(() => listed(page).then((rows) => new Set(rows).size)).toBe(340);
		await expect(page.locator(".review-bar")).toContainText("340");
		expect(asked).toEqual([]);
		await fileRow(page, fileId).click();
		await expect(code(page)).toContainText("Loading the diff…");
	}
});

test("comparisons: C7 a long list and a long diff draw only the rows near the view", async ({
	page,
}) => {
	const { made, after } = await reviewed();
	const count = 1200;
	const text = (word: string) =>
		Array.from({ length: count }, (_, index) => `${word} ${index}\n`).join("");
	const [one, two, three] = ["1", "2", "3"].map((digit) => digit.repeat(40)) as [
		string,
		string,
		string,
	];
	Object.assign(made.texts, { [one]: text("one"), [two]: text("two"), [three]: text("three") });
	const many = (own: SnapshotManifest, newBlob: string): SnapshotManifest => {
		const [file] = own.files as [FileChange];
		return {
			...own,
			evidenceIds: [],
			files: Array.from({ length: count }, (_, index) => ({
				...file,
				fileId: `file_${index}`,
				oldPath: `src/${index}.ts`,
				newPath: `src/${index}.ts`,
				oldBlob: one,
				newBlob,
				changedLines: undefined,
			})),
		};
	};
	made.manifest = many(made.manifest, two);
	made.evidence = [];
	const later = many(after, three);
	const command = await madeUpCommand(made);
	await act(command, "snap_1", decision);
	command.host.move("rev_1", later);
	const [file] = later.files as [FileChange];
	made.patches.splice(
		0,
		made.patches.length,
		await filePatch(file, "cmp_2", { text: async (blob) => made.texts[blob] }),
	);
	await serve(page, command);
	await page.goto(`${changes}?view=tree`);
	for (const name of [toPrevious, toSince, toLatest]) {
		await link(page, name).click();
		await expect(named(page)).toContainText(name === toPrevious ? "Earlier" : name);
		if (name !== toSince) {
			await openTree(page).click();
		}
		await fileRow(page, "file_0").click();
		await expect(code(page).locator("tr[data-line]").first()).toBeVisible();
		expect(await code(page).locator("tr[data-line]").count()).toBeLessThan(count / 2);
		expect((await listed(page)).length).toBeLessThan(count / 2);
	}
});

/** What axe finds, once nothing fades in any more. */
const violations = async (page: Page) => {
	await page.waitForFunction(() => document.getAnimations().length === 0);
	return (await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [
		id,
		nodes.map(({ html }) => html),
	]);
};

test("comparisons: C8 each move works by keyboard alone, and says what it opened", async ({
	page,
}) => {
	await moved(page);
	await page.goto(changes);
	await expect(strip(page)).toBeVisible();
	const main = page.getByRole("main");
	for (const [name, title] of [
		[toPrevious, "Earlier comparison"],
		[toSince, "Changes since your review"],
		[toLatest, "Latest comparison"],
	] as const) {
		await tabTo(page, link(page, name));
		await expect(link(page, name)).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(named(page)).toContainText(title);
		// The focus goes on from the page's own start, whose description names the comparison.
		await expect(main).toBeFocused();
		await expect(main).toHaveAccessibleDescription(new RegExp(`^${title} from`));
		await page.evaluate(() => (document.activeElement as HTMLElement).blur());
	}
});

/** Whether nothing covers this. */
const isOnTop = (each: Locator) =>
	each.evaluate((element) => {
		const { left, top, bottom } = element.getBoundingClientRect();
		return [top + 2, bottom - 2].every((y) =>
			element.contains(document.elementFromPoint(left + 4, y)),
		);
	});

test("comparisons: C8 on a phone the header never covers a link that takes the focus", async ({
	page,
}) => {
	await page.setViewportSize(phone);
	await moved(page);
	await page.goto("/reviews/rev_1/overview?comparison=cmp_1");
	const links = strip(page).getByRole("link");
	await expect(links).toHaveCount(2);
	for (const each of await links.all()) {
		// Just under the header that stays on top, where the page has no reason of its own to scroll.
		await each.evaluate((element) => scrollBy(0, element.getBoundingClientRect().top - 2));
		await expect.poll(() => isOnTop(each)).toBe(false);
		await each.focus();
		await expect.poll(() => isOnTop(each)).toBe(true);
	}
});

test("comparisons: C8 a read-only diff is one stop for Tab, and the arrow keys go along its lines", async ({
	page,
}) => {
	await moved(page);
	await page.goto(`${changes}?comparison=cmp_1&view=tree&file=${files.changed}`);
	const rows = code(page).locator("tr[data-line]");
	await expect(rows).toHaveCount(5);
	// It has no column for comments, which a screen reader would name on every line.
	await expect(code(page).getByRole("columnheader")).toHaveText([
		"Old line",
		"New line",
		"Change",
		"Code",
	]);
	await expect(code(page).locator('tr[tabindex="0"]')).toHaveCount(1);
	await tabTo(page, code(page).locator('tr[tabindex="0"]'));
	await page.keyboard.press("Home");
	await expect(rows.first()).toBeFocused();
	await page.keyboard.press("ArrowDown");
	await expect(rows.nth(1)).toBeFocused();
	await page.keyboard.press("End");
	await expect(rows.last()).toBeFocused();
	await expect(rows.last()).toHaveAttribute("tabindex", "0");
	await expect(code(page).locator('tr[tabindex="0"]')).toHaveCount(1);
	expect(await rows.last().evaluate((row) => getComputedStyle(row).outlineStyle)).toBe("solid");
});

for (const [size, viewport] of [
	["desktop", { width: 1280, height: 800 }],
	["phone", phone],
] as const) {
	test(`comparisons: C8 on a ${size} no state of the strip breaks a rule or scrolls sideways`, async ({
		page,
	}) => {
		await page.setViewportSize(viewport);
		const { command, made, after } = await moved(page);
		const states: Array<[string, string]> = [
			["", "Latest comparison"],
			["?comparison=cmp_1", "Earlier comparison"],
			[`?comparison=cmp_1&view=tree&file=${files.changed}`, inLatest],
			[`?comparison=cmp_1&view=tree&file=${files.binary}`, "lists no file"],
			["?comparison=cmp_2&since=cmp_1&view=tree", "Changes since your review"],
			[
				`?comparison=cmp_2&since=cmp_1&view=tree&file=${files.changed}`,
				"Changes since your review",
			],
		];
		const check = async (text: string) => {
			await expect(strip(page)).toContainText(text);
			expect(
				await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
			).toBeLessThanOrEqual(0);
			for (const each of await strip(page).getByRole("link").all()) {
				expect((await each.boundingBox())?.height).toBeGreaterThanOrEqual(24);
			}
			expect(await violations(page)).toEqual([]);
		};
		for (const [query, text] of states) {
			await page.goto(`${changes}${query}`);
			await check(text);
		}
		await page.goto("/reviews/rev_1/findings?comparison=cmp_2&since=cmp_1");
		await check("Changes since your review");
		command.host.lose("rev_1", "snap_1");
		await page.goto(changes);
		await check("can't be read any more");
		expect([made.reviewId, after.snapshotId]).toEqual(["rev_1", "snap_2"]);
	});
}

const isSince = ({ history }: ReviewAnswer) => history?.opened.since !== undefined;

test("comparisons: C10 every kind of file stays in the list of each comparison, with its state", async ({
	page,
}) => {
	const { made, after } = await reviewed();
	const [changed, binary, lost] = made.manifest.files as [FileChange, FileChange, FileChange];
	const kinds = (newBlob: string): Array<FileChange> => [
		{ ...changed, newBlob },
		{ ...binary, newBlob: newBlob === blobs.changedNew ? blobs.binaryNew : blobs.lostNew },
		{
			...lost,
			fileId: "file_closed",
			newPath: "src/closed.ts",
			oldPath: "src/closed.ts",
			newBlob,
			patch: "inaccessible",
		},
		{
			...lost,
			fileId: "file_generated",
			newPath: "pnpm-lock.yaml",
			oldPath: "pnpm-lock.yaml",
			newBlob,
			patch: "truncated",
		},
		renamedFrom(lost),
		{
			...lost,
			fileId: "file_deleted",
			oldPath: "src/deleted.ts",
			newPath: null,
			newBlob: null,
			newMode: null,
			status: "removed",
		},
	];
	made.manifest.files = kinds(blobs.changedNew);
	after.files = kinds(blobs.changedLater);
	const command = await madeUpCommand(made);
	await act(command, "snap_1", decision);
	await push(command, made, after);
	// The host in memory leaves out what both heads have alike, so the two kinds it can't make are added.
	const alike = after.files.slice(4);
	await serve(
		page,
		command,
		(answer) =>
			isSince(answer)
				? {
						...answer,
						manifest: {
							...answer.manifest,
							files: [...answer.manifest.files, ...alike],
						},
					}
				: answer,
		(path) => (path.includes("_to_") ? patchIn(made, alike, path) : undefined),
	);
	const ids = after.files.map(({ fileId }) => fileId);
	for (const query of ["comparison=cmp_2", "comparison=cmp_1", "comparison=cmp_2&since=cmp_1"]) {
		await page.goto(`${changes}?${query}&view=tree`);
		await expect.poll(async () => new Set(await listed(page))).toEqual(new Set(ids));
		for (const [fileId, text] of [
			[files.binary, "This is a binary file."],
			["file_closed", "isn't available"],
			["file_generated", "Part of this diff is missing"],
			["file_moved", "src/old-name.ts"],
			["file_deleted", "This file was deleted."],
		] as const) {
			await fileRow(page, fileId).click();
			await expect(code(page)).toContainText(text);
		}
	}
});

const group = (comparisonId: string): Pattern => ({
	id: `pattern_${comparisonId}`,
	ruleId: "replace-text",
	ruleVersion: "1",
	comparisonId,
	manifestDigest: `sha256:${"6".repeat(64)}`,
	transformation: { kind: "replace-text", from: "2", to: "3" },
	candidates: [files.changed, files.lost],
	matches: [files.changed, files.lost].map((fileId) => ({ fileId, occurrences: 1 })),
	exceptions: [],
});

test("comparisons: C11 no group can be marked on a comparison that is earlier, since or incomplete", async ({
	page,
}) => {
	const { made, after } = await reviewed();
	const command = await madeUpCommand(made);
	await act(command, "snap_1", decision);
	await push(command, made, after);
	await serve(page, command, (answer) => ({
		...answer,
		patterns: [group(answer.manifest.comparison.id)],
		providerCheck: { kind: "incomplete", files: 9, added: 1, removed: 1, missing: 6 },
	}));
	for (const [query, id, isReadOnly] of [
		["comparison=cmp_2", "cmp_2", false],
		["comparison=cmp_1", "cmp_1", true],
		["comparison=cmp_2&since=cmp_1", "cmp_1_to_cmp_2", true],
	] as const) {
		await page.goto(`${changes}?${query}&view=patterns&pattern=pattern_${id}`);
		const open = page.locator(`[data-pattern="pattern_${id}"]`);
		await expect(open.locator(".nav-group")).toBeVisible();
		await expect(open.getByRole("button", { name: /^(Review as a group|Undo)/ })).toHaveCount(0);
		await expect(open).toContainText(
			isReadOnly
				? "This group can't be marked here, since this comparison is read-only."
				: "This group can't be marked at once, since this review lacks files that GitHub lists.",
		);
	}
});

const earlierToggle = (page: Page) => strip(page).locator(".earlier-toggle");
const earlierRows = (page: Page) => strip(page).locator(".earlier-row");
const reopenedNote = (page: Page) => code(page).locator(".diff-reopened");
const commentNote = (page: Page) => code(page).locator(".comment-note");

/** Opens a file of the latest comparison in Tree. */
const openFile = (page: Page, fileId: string) => page.goto(`${changes}?view=tree&file=${fileId}`);
async function markOnPage(page: Page, fileId: string): Promise<void> {
	await openFile(page, fileId);
	await button(page, "Reviewed").click();
	await expect(button(page, "Reviewed")).toHaveAttribute("aria-pressed", "true");
}
/** A manifest with another file in place of `files.changed`. */
const withChanged = (
	manifest: SnapshotManifest,
	change: (file: FileChange) => FileChange,
): SnapshotManifest => ({
	...manifest,
	files: manifest.files.map((file) => (file.fileId === files.changed ? change(file) : file)),
});

const followed = { ...files, renamed: "file_renamed" };
for (const { name, next, fileId, text } of [
	{
		name: "a changed diff",
		next: (_: SnapshotManifest, after: SnapshotManifest) => after,
		fileId: followed.changed,
		text: "Its change is different from the one you reviewed.",
	},
	{
		name: "a diff that isn't whole any more",
		next: (made: SnapshotManifest) =>
			withChanged(made, (file) => ({ ...file, patch: "truncated" })),
		fileId: followed.changed,
		text: "Part of its change isn't here, so it can't be compared with what you reviewed.",
	},
	{
		name: "a file with another name",
		next: (made: SnapshotManifest) =>
			withChanged(made, (file) => ({
				...file,
				fileId: followed.renamed,
				newPath: "src/renamed.ts",
				status: "renamed",
			})),
		fileId: followed.renamed,
		text: "It has another name now. You reviewed it as src/changed.ts.",
	},
	{
		name: "a file that's as it was, without its mark",
		next: (made: SnapshotManifest) => made,
		fileId: followed.changed,
		text: "Its change is the one you reviewed, but your mark didn't follow it here.",
	},
]) {
	test(`earlier: C2 the page says why ${name} is open again`, async ({ page }) => {
		const { made, after } = await reviewed();
		const command = await madeUpCommand(made);
		await serve(page, command);
		await markOnPage(page, files.changed);
		const { snapshotId, comparison } = after;
		await push(command, made, { ...next(made.manifest, after), snapshotId, comparison });

		await openFile(page, fileId);
		await expect(reopenedNote(page)).toHaveText(`You reviewed this file on ccccccc. ${text}`);
		await earlierToggle(page).click();
		await expect(earlierRows(page)).toHaveCount(1);
		await expect(earlierRows(page)).toContainText(text);
	});
}

test("earlier: C2 the page says when only what a file was read with has changed", async ({
	page,
}) => {
	const { made, after } = await reviewed();
	const command = await madeUpCommand(made);
	await serve(page, command);
	// This mark was made with other descriptions than the latest comparison has.
	await act(command, "snap_1", mark(files.changed));
	const { snapshotId, comparison } = after;
	await push(command, made, { ...made.manifest, snapshotId, comparison });
	await openFile(page, files.changed);
	const text =
		"Its code is the same, but the description or the rule you reviewed it with changed.";
	await expect(reopenedNote(page)).toContainText(text);
	await earlierToggle(page).click();
	await expect(earlierRows(page)).toContainText(text);
});

test("earlier: C2 a file that left the change is listed apart, with no link", async ({ page }) => {
	const { made, after } = await reviewed();
	const command = await madeUpCommand(made);
	await serve(page, command);
	await markOnPage(page, files.binary);
	await push(command, made, after);
	await page.goto(changes);
	await expect(earlierToggle(page)).toHaveText("1 file not listed any more");
	await earlierToggle(page).click();
	const group = strip(page).getByRole("region", { name: "No longer under this path" });
	await expect(group).toContainText("logo.png");
	await expect(group).toContainText("The latest comparison lists no file under this path.");
	await expect(group.getByRole("link")).toHaveCount(0);
});

test("earlier: C2 a file whose name is withheld says once that it can't be followed", async ({
	page,
}) => {
	const { made, after } = await reviewed();
	const withheld = standIns.file(1);
	const hide = (file: FileChange) => ({ ...file, oldPath: withheld, newPath: withheld });
	made.manifest = withChanged(made.manifest, hide);
	const command = await madeUpCommand(made);
	await serve(page, command);
	await markOnPage(page, files.changed);
	await push(command, made, withChanged(after, hide));
	await openFile(page, files.changed);
	await earlierToggle(page).click();
	await expect(strip(page).locator(".earlier-panel")).toHaveText(
		"Files with a withheld name can't be followed from an earlier commit.",
	);
	await expect(reopenedNote(page)).toHaveCount(0);
	await expect(strip(page)).not.toContainText(withheld);
});

test("earlier: a failure stops nothing and offers another try, and a host that doesn't say changes nothing", async ({
	page,
}) => {
	const { command } = await moved(page);
	await act(command, "snap_2", mark(files.lost));
	let status: number | undefined = 500;
	await page.route("**/earlier", (route) =>
		status === undefined
			? route.fallback()
			: route.fulfill({ status, json: { code: "not_found", message: "Made up." } }),
	);
	await openFile(page, files.changed);
	const alert = strip(page).getByRole("alert");
	await expect(alert).toContainText("Your earlier work couldn't be read.");
	await expect(code(page)).toContainText("limit = 2");
	await expect(button(page, "Mark & next")).toBeVisible();
	await tabTo(page, alert.getByRole("button", { name: "Try again" }));
	status = undefined;
	await page.keyboard.press("Enter");
	await expect(alert).toHaveCount(0);
	await expect(page.locator(".review-decision")).toHaveText(
		"You commented on ccccccc. Decide again on ddddddd.",
	);
	await expect(strip(page)).toBeFocused();

	status = 404;
	const answered = page.waitForResponse(/\/earlier$/);
	await openFile(page, files.changed);
	await answered;
	await expect(code(page)).toContainText("limit = 2");
	await expect(strip(page).getByRole("alert")).toHaveCount(0);
	await expect(strip(page).getByRole("button")).toHaveCount(0);
	await expect(page.locator(".review-decision")).toHaveCount(0);
});

const fixture = new URL("../../fixtures/scale/anchors/", import.meta.url);
const recorded = <T>(path: string): T =>
	JSON.parse(readFileSync(new URL(path, fixture), "utf8")) as T;
const feed = { fileId: "file_status_feed", path: "services/tracking/src/status-feed.ts", line: 23 };

/**
 * The public equivalent of n8n #46420, with a comment on the line that its finding cites, and then
 * a second head where that file has another text. The page is on the latest comparison.
 */
async function secondHead(page: Page, edit: (lines: Array<string>) => Array<string>) {
	const manifest = recorded<SnapshotManifest>("snapshot-manifest.json");
	const finding = recorded<Evidence>("evidence/ev_stale_estimate.json");
	const source = (side: "base" | "head") =>
		readFileSync(new URL(`source/${side}/${feed.path}`, fixture), "utf8");
	const file = manifest.files.find(({ fileId }) => fileId === feed.fileId)!;
	const now = edit(source("head").split(/(?<=\n)/)).join("");
	const newBlob = gitBlobId(Buffer.from(now));
	const edited = { ...file, newBlob, patchDigest: await patchDigest({ ...file, newBlob }) };
	const second: SnapshotManifest = {
		...manifest,
		snapshotId: "snap_second",
		comparison: { ...manifest.comparison, id: "cmp_second", head: "d".repeat(40) },
		files: manifest.files.map((each) => (each === file ? edited : each)),
		evidenceIds: [],
	};
	const texts = {
		[file.oldBlob ?? ""]: source("base"),
		[file.newBlob ?? ""]: source("head"),
		[newBlob]: now,
	};
	const text = async (blob: string) => texts[blob];
	const made = {
		reviewId: "rev_1",
		title: "anchors",
		manifest,
		patches: [await filePatch(file, manifest.comparison.id, { text })],
		evidence: [finding],
		found: { cmp_second: { evidence: [], checks: null } },
		texts,
	};
	const command = await madeUpCommand(made);
	await serve(page, command);
	await openFile(page, feed.fileId);
	await button(page, `Comment on line ${feed.line}`).click();
	await page.getByRole("textbox", { name: `Comment on line ${feed.line}` }).fill("Is it newer?");
	await button(page, "Add comment").click();
	await expect(commentNote(page)).toContainText("Is it newer?");
	made.patches.splice(0, 1, await filePatch(edited, "cmp_second", { text }));
	command.host.move("rev_1", second);
	await openFile(page, feed.fileId);
}
/** The line that a note of the diff stands under. */
const lineAbove = (note: Locator) =>
	note.locator("xpath=ancestor-or-self::tr[1]/preceding-sibling::tr[@data-line][1]");
const original = "subscriber({ ...event, estimate: stop.arrival });";
const findingNote = (page: Page) =>
	code(page).locator("tr").filter({ hasText: "A second plan for a parcel" });

/** The earlier comparison has both on the line they were written for. */
async function expectOriginal(page: Page): Promise<void> {
	await link(page, toPrevious).click();
	await expectOpen(page, "Earlier comparison", "0c7a686", "d3b1b33");
	await openTree(page).click();
	await fileRow(page, feed.fileId).click();
	for (const note of [commentNote(page), findingNote(page)]) {
		await expect(note).toHaveCount(1);
		await expect(lineAbove(note)).toHaveAttribute("data-line", `new-${feed.line}`);
	}
	await expect(lineAbove(commentNote(page))).toContainText(original);
	await link(page, inLatest).click();
	await expectOpen(page, "Latest comparison", "0c7a686", second);
}

test("earlier: C5 a comment on a deleted line never goes to its copy elsewhere", async ({
	page,
}) => {
	const copy = ["\n", "export function again() {\n", `\t\t${original}\n`, "}\n"];
	await secondHead(page, (lines) => [
		...lines.filter((_, index) => index !== feed.line - 1),
		...copy,
	]);
	const expectOutdated = async () => {
		await expect(code(page).locator("tr[data-line]", { hasText: original })).toHaveCount(1);
		await expect(commentNote(page)).toHaveCount(1);
		await expect(commentNote(page)).toContainText("Outdated");
		await expect(commentNote(page).locator(".code-text")).toContainText(original);
		await expect(code(page).locator("tr .comment-note")).toHaveCount(0);
		await expect(findingNote(page)).toHaveCount(0);
	};
	await expectOutdated();
	await expectOriginal(page);
	await expectOutdated();
});

test("earlier: C5 a comment on a line that moved goes with it, and back", async ({ page }) => {
	const added = Array.from({ length: 4 }, (_, index) => `// Line ${index}.\n`);
	await secondHead(page, (lines) => [...added, ...lines]);
	const expectMoved = async () => {
		await expect(commentNote(page)).toHaveCount(1);
		await expect(commentNote(page)).not.toContainText("Outdated");
		await expect(lineAbove(commentNote(page))).toHaveAttribute("data-line", `new-${feed.line + 4}`);
		await expect(lineAbove(commentNote(page))).toContainText(original);
		await expect(findingNote(page)).toHaveCount(0);
	};
	await expectMoved();
	await expectOriginal(page);
	await expectMoved();
});

const checkRun = (result: CheckRun["result"], evidenceIds = ["ev_1"]): CheckRun => ({
	id: `check_${result}`,
	name: "Citations",
	result,
	revision: first,
	output: "",
	completedAt: "2026-01-05T10:00:00Z",
	evidenceIds,
});
/** A review whose finding was resolved on `cmp_1`, and what its two comparisons found. */
async function rechecked(
	page: Page,
	isStillThere: boolean,
	checks: { before: Array<CheckRun> | null; now: Array<CheckRun> | null },
): Promise<void> {
	const { made, after } = await reviewed();
	const evidence = isStillThere ? made.evidence : [];
	const command = await madeUpCommand({
		...made,
		found: {
			cmp_1: { evidence: made.evidence, checks: checks.before },
			cmp_2: { evidence, checks: checks.now },
		},
	});
	await act(command, "snap_1", { kind: "resolve-finding", evidenceId: "ev_1" });
	await push(command, made, { ...after, evidenceIds: evidence.map(({ id }) => id) });
	await serve(page, command);
	await page.goto("/reviews/rev_1/findings");
}
const resolvedBefore = "You resolved this on ccccccc. Resolve it again if that still holds.";

test("earlier: C7 a finding whose check says something else is open again, with both results", async ({
	page,
}) => {
	await rechecked(page, true, { before: [checkRun("warning")], now: [checkRun("failed")] });
	const row = page.locator(".findings li").first();
	const text = "The check “Citations” said “Warning” on ccccccc. It says “Failed” now.";
	await expect(row).toContainText("Open");
	await expect(row).toContainText(resolvedBefore);
	await expect(row).toContainText(text);
	await row.getByRole("button").click();
	await expect(page.getByRole("region", { name: "Finding", exact: true })).toContainText(text);
});

test("earlier: C7 a resolved finding that went away with its check is open, and only links back", async ({
	page,
}) => {
	await rechecked(page, false, { before: [checkRun("failed")], now: [] });
	const group = page.getByRole("region", { name: "From earlier commits" });
	await expect(group.getByRole("listitem")).toHaveCount(1);
	await expect(group.locator(".finding-status")).toHaveText("Open");
	await expect(group).toContainText(
		"The check “Citations” said “Failed” on ccccccc. This check isn't there any more.",
	);
	await expect(group.getByRole("link")).toHaveText("Open it on ccccccc");
	await expect(group.getByRole("button")).toHaveCount(0);
});

test("earlier: C7 where nobody could read the checks, the page says nothing of them", async ({
	page,
}) => {
	await rechecked(page, true, { before: [checkRun("failed")], now: null });
	const row = page.locator(".findings li").first();
	await expect(row).toContainText(resolvedBefore);
	await expect(page.getByRole("main")).not.toContainText("The check “");
});

const longPath = `src/${"deeply-nested-folder/".repeat(8)}changed.ts`;
const longLine = `export const retries = ${"3 + ".repeat(60)}0;\n`;
const longNames = (file: FileChange) => ({ ...file, oldPath: longPath, newPath: longPath });
/** A review with a file to read again, an outdated comment and a finding that went away. */
async function withEarlierWork(page: Page): Promise<void> {
	const { made, after } = await reviewed();
	made.manifest = withChanged(made.manifest, longNames);
	made.texts[blobs.changedNew] = `export const limit = 1;\n${longLine}export function run() {}\n`;
	const command = await madeUpCommand({
		...made,
		found: { cmp_2: { evidence: [], checks: null } },
	});
	await serve(page, command);
	await markOnPage(page, files.changed);
	await button(page, "Comment on line 2").click();
	await page.getByRole("textbox", { name: "Comment on line 2" }).fill("Why so many?");
	await button(page, "Add comment").click();
	await expect(commentNote(page)).toContainText("Why so many?");
	made.texts[blobs.changedLater] = "export const limit = 1;\nexport function run() {}\n";
	const later = withChanged(after, longNames);
	await push(command, made, { ...later, evidenceIds: [] });
	await openFile(page, files.lost);
	await expect(earlierToggle(page)).toHaveText("1 file reopened, 1 outdated comment");
}

test("earlier: C14 the earlier work is opened, followed and read by keyboard alone", async ({
	page,
}) => {
	await withEarlierWork(page);
	await tabTo(page, earlierToggle(page));
	await page.keyboard.press("Enter");
	await expect(earlierToggle(page)).toHaveAttribute("aria-expanded", "true");
	await tabTo(page, strip(page).getByRole("link", { name: longPath }), 5);
	await page.keyboard.press("Enter");
	await expect(code(page).locator(".diff-path")).toHaveAttribute("title", longPath);
	await expect(strip(page).locator(".earlier-panel")).toHaveCount(0);
	// The focus goes on from a place that's still on the page.
	await expect(page.locator("body")).not.toBeFocused();
	await expect(reopenedNote(page)).toBeVisible();
	await expect(commentNote(page)).toContainText("Outdated");

	await page.goto("/reviews/rev_1/findings");
	await tabTo(page, page.getByRole("link", { name: "Open it on ccccccc" }));
	await page.keyboard.press("Enter");
	await expectOpen(page, "Earlier comparison", base, first);
	await expect(page.getByRole("region", { name: "Finding", exact: true })).toContainText(
		"cites `retries`",
	);
});

test("earlier: C14 on a phone nothing of it scrolls the page sideways or breaks a rule", async ({
	page,
}) => {
	await withEarlierWork(page);
	await page.setViewportSize(phone);
	const check = async () => {
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
		).toBeLessThanOrEqual(0);
		expect(await violations(page)).toEqual([]);
	};
	await check();
	await earlierToggle(page).click();
	await expect(earlierRows(page)).toHaveCount(2);
	await check();
	await strip(page).getByRole("link", { name: longPath }).click();
	// Under the header and above the bar, which both stay on top.
	await expect.poll(() => isOnTop(reopenedNote(page))).toBe(true);
	await expect(commentNote(page)).toContainText("Outdated");
	await check();
	await page.goto("/reviews/rev_1/findings");
	await expect(page.getByRole("region", { name: "From earlier commits" })).toBeVisible();
	await check();
});
