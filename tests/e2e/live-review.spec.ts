import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { madeUpCommand } from "../../apps/web/app/review/live-support";
import { files, madeUpReview, movedOn } from "../../packages/api/src/made-up-review";
import type { DependencyEdge } from "../../packages/contracts/src/index";

// The built app as the `mergemap` command serves it: the page names the local provider, and a
// made-up command in the test's own process answers its requests.

const changes = `/reviews/rev_1/review-changes?file=${files.changed}`;
const reason = "No adapter covers this file.";
const guess =
	"The systems and subsystems are a guess from the folders, since this revision has no usable codespace.json. It isn't valid JSON.";
const notice = "This head isn't on any remote-tracking branch, so it isn't pushed.";
const stopped = "Mergemap has stopped, so this wasn't saved. Run mergemap again.";
const moved = "This wasn't saved, since the review has moved on.";
const movedOnText =
	"This review has moved on since this page opened, so what you do here isn't saved. Open it as it is now.";
const noSession = "This page has no session. Run mergemap again and open its link.";

/** The made-up review as a run with no adapter saves it: owned by its folders, and not analyzed. */
async function unanalyzedReview() {
	const made = await madeUpReview();
	const missing = { status: "unavailable", reason } as const;
	const available = { status: "available" } as const;
	const { manifest } = made;
	return {
		...made,
		manifest: {
			...manifest,
			systems: [{ id: "sys_src", name: "src" }],
			subsystems: [
				{ id: "sub_src", name: "src files", systemId: "sys_src" },
				{ id: "sub_empty", name: "empty", systemId: "sys_src" },
			],
			ownership: {
				base: { source: "directories" as const },
				head: { source: "directories" as const, problem: "It isn't valid JSON." },
			},
			files: manifest.files.map((file) => ({ ...file, ownerIds: ["sub_src"] })),
			coverage: [...manifest.files, ...manifest.unchangedFiles].map(({ fileId }) => ({
				scope: { kind: "file" as const, fileId },
				capabilities: {
					repository: available,
					syntax: missing,
					semantics: missing,
					framework: missing,
					verification: missing,
				},
			})),
		},
	};
}

/** Serves the page and a command, or one that another page has. A test can take either part away. */
async function serve(page: Page, running?: Awaited<ReturnType<typeof madeUpCommand>>) {
	const review = await unanalyzedReview();
	const command = running ?? (await madeUpCommand(review));
	const state = { isUp: true, hasSession: true };
	await page.route("**/*", async (route) => {
		const request = route.request();
		const { pathname, search } = new URL(request.url());
		if (request.isNavigationRequest()) {
			const response = await route.fetch();
			const page = await response.text();
			const tag = '<meta name="mergemap-provider" content="recorded">';
			expect(page.split(tag)).toHaveLength(2);
			await route.fulfill({ response, body: page.replace(tag, tag.replace("recorded", "local")) });
		} else if (!pathname.startsWith("/api/")) {
			await route.continue();
		} else if (!state.isUp) {
			await route.abort("connectionrefused");
		} else {
			const answer = await command.fetchAs(state.hasSession ? "user_1" : undefined)(
				`${pathname}${search}`,
				{
					method: request.method(),
					headers: { "content-type": request.headers()["content-type"] ?? "" },
					body: request.postData() ?? undefined,
				},
			);
			await route.fulfill({
				status: answer.status,
				contentType: "application/json",
				body: await answer.text(),
			});
		}
	});
	return { command, review, state };
}

const alert = (page: Page, text: string) => page.getByRole("alert").filter({ hasText: text });
const code = (page: Page) => page.getByRole("region", { name: "Code diff" });
const details = (page: Page) => page.getByRole("region", { name: "Impact details" });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const savedText = (page: Page) => page.getByText("Saved on this machine", { exact: true });
const editor = (page: Page) => page.getByRole("textbox", { name: "Comment on line 2" });
const milestones = ({ command }: Awaited<ReturnType<typeof serve>>) =>
	command.received.filter(({ path }) => path === "/api/local/milestones").map(({ body }) => body);

test("C3: no tab says that dependencies are absent or complete when nothing was analyzed", async ({
	page,
}) => {
	const problems: Array<string> = [];
	page.on("pageerror", ({ message }) => problems.push(message));
	await serve(page);
	await page.goto("/reviews/rev_1");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("limit-retries");
	await expect(alert(page, notice)).toBeVisible();
	await expect(page.getByText(guess)).toBeVisible();
	await expect(page.getByText("3 files with unresolved coverage")).toBeVisible();

	for (const area of ["sys_src", "sub_src", "sub_empty"]) {
		await page.goto(`/reviews/rev_1?area=${area}`);
		await expect(details(page)).toContainText("Dependencies weren't analyzed.");
		await expect(details(page)).not.toContainText("No dependencies");
	}
	for (const fileId of Object.values(files)) {
		await page.goto(`/reviews/rev_1?file=${fileId}`);
		await expect(details(page)).toContainText(`Not analyzed. ${reason}`);
		await expect(details(page)).toContainText("Dependencies weren't analyzed.");
	}
	for (const address of ["/reviews/rev_1", changes]) {
		await page.goto(address);
		await page.getByText("Connections not drawn: 0").click();
		await expect(
			page.getByText(
				"Dependencies weren't analyzed, so there may be connections the map doesn't show.",
			),
		).toBeVisible();
		await expect(page.getByText("Every connection this change touches is on the map.")).toHaveCount(
			0,
		);
		await expect(page.getByText(guess)).toBeVisible();
	}
	await expect(code(page)).toContainText(`Not analyzed. ${reason}`);

	await page.goto("/reviews/rev_1/checks");
	await expect(
		page.getByText(
			"This comparison has no pull request here, so Mergemap doesn't know its checks.",
		),
	).toBeVisible();
	await expect(page.getByText(guess)).toHaveCount(0);
	expect(problems).toEqual([]);
});

test("C3: an area whose connections aren't listed doesn't say that it has none", async ({
	page,
}) => {
	const review = await unanalyzedReview();
	const edge = {
		kind: "imports" as const,
		sourceFileId: files.changed,
		producer: { id: "made-up", version: "1" },
		anchors: [],
	} satisfies Partial<DependencyEdge>;
	const edges: Array<DependencyEdge> = [
		{ ...edge, id: "edge_in", status: "resolved", target: { kind: "file", fileId: files.binary } },
		{
			...edge,
			id: "edge_out",
			status: "unresolved",
			target: { kind: "unresolved", reference: "x" },
		},
	];
	for (const listed of edges) {
		const manifest = { ...review.manifest, edges: [listed] };
		await serve(page, await madeUpCommand({ ...review, manifest }));
		await page.goto("/reviews/rev_1?area=sub_src");
		await expect(details(page)).toContainText(
			"Some files weren't analyzed, so there may be more dependencies.",
		);
		await page.unrouteAll();
	}
});

test("C14: what a reviewer writes is saved on this machine, for a browser that kept nothing", async ({
	page,
	browser,
}) => {
	const { command } = await serve(page);
	await page.goto(changes);
	await button(page, "Comment on line 2").click();
	await editor(page).fill("Why 3?");
	await expect(savedText(page)).toBeVisible();
	await button(page, "Add comment").click();
	await expect(editor(page)).toHaveCount(0);
	await expect(code(page).locator("[data-comment]")).toContainText("Why 3?");
	await expect(button(page, "Comment on line 2")).toBeFocused();
	await button(page, "Mark & next").click();
	await expect(page.locator(".review-progress")).toContainText("1 of 3");
	await button(page, "Finish review").click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toContainText("Your decision is saved on this machine.");
	await dialog.getByLabel("Approve").check();
	await dialog.getByRole("button", { name: "Save decision" }).click();
	await expect(dialog).toBeHidden();
	expect(await page.evaluate(() => localStorage.length)).toBe(0);

	const other = await browser.newContext();
	const later = await other.newPage();
	await serve(later, command);
	await later.goto(new URL(changes, page.url()).href);
	await expect(code(later).locator("[data-comment]")).toContainText("Why 3?");
	await expect(later.locator(".review-progress")).toContainText("1 of 3");
	await expect(later.getByText(/^Approved at/)).toBeVisible();
	await other.close();
});

test("C14: a write that fails keeps what was typed, says why and shows nothing as saved", async ({
	page,
}) => {
	const { command, review, state } = await serve(page);
	await page.goto(changes);
	await button(page, "Comment on line 2").click();
	await editor(page).fill("Why");
	await expect(savedText(page)).toBeVisible();
	state.isUp = false;
	await editor(page).fill("Why 3?");
	await expect(alert(page, stopped)).toBeVisible();
	await expect(savedText(page)).toHaveCount(0);
	await button(page, "Add comment").click();
	await expect(editor(page)).toHaveValue("Why 3?");
	await expect(code(page).locator("[data-comment]")).toHaveCount(0);
	await button(page, "Mark & next").click();
	await expect(code(page).locator(".diff-path")).toHaveAttribute("title", "src/changed.ts");
	await expect(page.locator(".review-progress")).toContainText("0 of 3");

	await button(page, "Finish review").click();
	const dialog = page.getByRole("dialog");
	await dialog.getByLabel("Comment", { exact: true }).last().fill("Later.");
	await dialog.getByRole("button", { name: "Save decision" }).click();
	await expect(dialog.getByRole("alert")).toHaveText(stopped);
	await expect(dialog.getByRole("textbox")).toHaveValue("Later.");
	await expect(dialog).not.toContainText("is saved on this machine");
	await dialog.getByRole("button", { name: "Cancel" }).click();

	state.isUp = true;
	await button(page, "Add comment").click();
	await expect(code(page).locator("[data-comment]")).toHaveCount(1);
	await expect(alert(page, stopped)).toHaveCount(0);

	command.host.move("rev_1", movedOn(review));
	await button(page, "Reviewed").click();
	await expect(alert(page, moved)).toBeVisible();
	await expect(alert(page, movedOnText)).toBeVisible();
	await expect(button(page, "Reviewed")).toHaveAttribute("aria-pressed", "false");
	state.hasSession = false;
	await button(page, "Reviewed").click();
	await expect(alert(page, noSession)).toBeVisible();
});

test("follow: C25 a run that can't read the later comparison sends the reader to the latest run", async ({
	page,
}) => {
	const { command } = await serve(page);
	command.setSync(() => ({
		isSharing: false,
		signInNeeded: false,
		items: [],
		latest: { snapshotId: "snap_1", isCurrent: false },
	}));
	await page.goto(changes);
	await expect(
		alert(
			page,
			"This review has moved on since this page opened, so what you do here isn't saved. Open this review from the latest mergemap run.",
		),
	).toBeVisible();
	await expect(page.getByRole("link", { name: "Open it as it is now" })).toHaveCount(0);
});

test("C14: a place that couldn't be asked for is asked for again by the next write", async ({
	page,
}) => {
	const { state } = await serve(page);
	await page.goto(changes);
	await expect(code(page).locator("tr[data-line]").first()).toBeVisible();
	state.isUp = false;
	await button(page, "Comment on line 2").click();
	await editor(page).fill("W");
	await expect(alert(page, stopped)).toBeVisible();
	state.isUp = true;
	await editor(page).fill("Why?");
	await expect(savedText(page)).toBeVisible();
	await expect(alert(page, stopped)).toHaveCount(0);
});

test("C14: two quick presses add one comment", async ({ page }) => {
	const { command } = await serve(page);
	await page.goto(changes);
	await button(page, "Comment on line 2").click();
	await editor(page).fill("Once.");
	await button(page, "Add comment").evaluate((element: HTMLElement) => {
		element.click();
		element.click();
	});
	await expect(editor(page)).toHaveCount(0);
	const sent = command.received.filter(
		({ method, path }) => method === "POST" && path.endsWith("/events"),
	);
	expect(sent).toHaveLength(1);
});

test("C14: a page with no session, or a command that ended, says so before anything opens", async ({
	page,
}) => {
	const { state } = await serve(page);
	state.hasSession = false;
	await page.goto(changes);
	await expect(alert(page, noSession)).toBeVisible();
	state.isUp = false;
	await page.goto(changes);
	await expect(alert(page, "Mergemap has stopped. Run mergemap again.")).toBeVisible();
});

test("C17: the page reports the map, and a patch or the sentence in its place, once each", async ({
	page,
}) => {
	const served = await serve(page);
	const both = [{ name: "map" }, { name: "patch" }];
	const sorted = () =>
		milestones(served).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
	// Tree's order is the manifest's, where the binary file comes next.
	await page.goto(`${changes}&view=tree`);
	await expect.poll(sorted).toEqual(both);
	await button(page, "Mark & next").click();
	await expect(code(page)).toContainText("This is a binary file.");
	expect(sorted()).toEqual(both);

	served.command.received.length = 0;
	await page.goto(`/reviews/rev_1/review-changes?file=${files.binary}`);
	await expect.poll(sorted).toEqual(both);

	served.command.received.length = 0;
	await page.goto("/reviews/rev_1");
	await expect.poll(sorted).toEqual([{ name: "map" }]);
});

test("C1: the home page leads to the review this run opened, and to no recorded one", async ({
	page,
}) => {
	await serve(page);
	const recorded: Array<string> = [];
	page.on("request", (request) => {
		if (request.url().includes("pr-482")) {
			recorded.push(request.url());
		}
	});
	await page.goto("/");
	await expect(page.getByText("the sample review")).toHaveCount(0);
	await page.getByRole("link", { name: "the one this run of mergemap opened" }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("limit-retries");
	expect(recorded).toEqual([]);
});

/** What a test makes of the drafts a page saves. */
interface DraftAnswers {
	answer: "saved" | "refused" | "none";
}
/** Takes a test's say on whether drafts are saved, refused, or never answered. */
async function onDrafts(page: Page) {
	const error = { code: "internal_error", message: "Something went wrong." };
	const drafts: DraftAnswers = { answer: "saved" };
	await page.route("**/drafts", async (route) => {
		if (route.request().method() !== "PUT" || drafts.answer === "saved") {
			await route.fallback();
		} else if (drafts.answer === "refused") {
			await route.fulfill({ status: 500, json: error });
		}
	});
	return drafts;
}
const unsaved = "This wasn't saved.";

test("C14: a draft that wasn't saved is never shown as saved, whatever is saved after it", async ({
	page,
}) => {
	const { command } = await serve(page);
	const drafts = await onDrafts(page);
	await page.goto(changes);
	await button(page, "Comment on line 2").click();
	await editor(page).fill("Why");
	await expect(savedText(page)).toBeVisible();
	drafts.answer = "refused";
	await editor(page).fill("Why 3?");
	await expect(alert(page, unsaved)).toBeVisible();
	await button(page, "Reviewed").click();
	await expect(button(page, "Reviewed")).toHaveAttribute("aria-pressed", "true");
	expect(command.drafts().map(({ body }) => body)).toEqual(["Why"]);
	await expect(savedText(page)).toHaveCount(0);
	await expect(alert(page, unsaved)).toBeVisible();
});

test("C14: a draft whose save is never answered isn't shown as saved, and outlasts its editor", async ({
	page,
}) => {
	await serve(page);
	const drafts = await onDrafts(page);
	await page.goto(changes);
	await button(page, "Comment on line 2").click();
	await editor(page).fill("Why");
	await expect(savedText(page)).toBeVisible();
	drafts.answer = "none";
	const asked = page.waitForRequest((request) => request.method() === "PUT");
	await editor(page).fill("Why 3?");
	await asked;
	await expect(savedText(page)).toHaveCount(0);
	await button(page, "Close").click();
	await button(page, "Continue your draft on line 2").click();
	await expect(editor(page)).toHaveValue("Why 3?");
	await expect(savedText(page)).toHaveCount(0);
});

test("C14: text that wasn't saved outlasts its editor and a visit to another file, until it's saved", async ({
	page,
}) => {
	const { command } = await serve(page);
	const drafts = await onDrafts(page);
	// Tree's order is the manifest's, where the binary file comes next.
	await page.goto(`${changes}&view=tree`);
	await button(page, "Comment on line 2").click();
	drafts.answer = "refused";
	await editor(page).fill("Why 3?");
	await expect(alert(page, unsaved)).toBeVisible();
	drafts.answer = "saved";

	await button(page, "Comment on this file").click();
	const onFile = page.getByRole("textbox", { name: "Comment on this file" });
	await onFile.fill("Fine.");
	await expect.poll(() => command.drafts().map(({ body }) => body)).toEqual(["Fine."]);
	await expect(alert(page, unsaved)).toBeVisible();
	drafts.answer = "refused";
	await onFile.fill("Fine now.");
	await expect(savedText(page)).toHaveCount(0);
	await button(page, "Mark & next").click();
	await expect(code(page)).toContainText("This is a binary file.");
	await expect(page.getByRole("button", { name: /^Continue your draft/ })).toHaveCount(0);
	await page.goBack();
	drafts.answer = "saved";

	await button(page, "Continue your draft on this file").click();
	await expect(onFile).toHaveValue("Fine now.");
	await onFile.fill("Fine.");
	await expect.poll(() => command.drafts().map(({ body }) => body)).toEqual(["Fine."]);
	await expect(alert(page, unsaved)).toBeVisible();
	await button(page, "Continue your draft on line 2").click();
	await expect(editor(page)).toHaveValue("Why 3?");
	await expect(savedText(page)).toHaveCount(0);
	await editor(page).fill("Why 3 now?");
	await expect(savedText(page)).toBeVisible();
	await expect(alert(page, unsaved)).toHaveCount(0);
	expect(command.drafts().map(({ body }) => body)).toEqual(["Fine.", "Why 3 now?"]);
});

test("on a phone, a mark that wasn't saved says so where the reviewer is", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	const { state } = await serve(page);
	await page.goto(changes);
	await expect(code(page).locator("table")).toBeVisible();
	const bar = page.locator(".review-bar");
	await expect(bar).not.toContainText(stopped);
	await page.evaluate(() => window.scrollTo({ top: 900, behavior: "instant" }));
	state.isUp = false;
	await button(page, "Mark & next").click();
	await expect(alert(page, stopped)).toHaveCount(1);
	await expect(bar.getByText(stopped)).toBeInViewport({ ratio: 1 });
	// A wide page keeps the alert itself in view.
	await page.setViewportSize({ width: 1440, height: 900 });
	await expect(alert(page, stopped)).toBeInViewport({ ratio: 1 });
	await expect(bar.getByText(stopped)).toBeHidden();
});

test("on a phone, a header that would hide half the page goes with it instead", async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	// The longest title GitHub takes.
	const title = "Retry a step".padEnd(256, " that failed");
	await serve(page, await madeUpCommand({ ...(await unanalyzedReview()), title }));
	await page.goto(changes);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText(title.trim());
	await expect(code(page).locator("table")).toBeVisible();
	const tabBar = page.locator(".tabs");
	const scrollTo = (top: number) =>
		page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), top);
	await scrollTo(600);
	await expect(tabBar).toBeInViewport();
	await page.addStyleTag({ content: "html { font-size: 200% }" });
	await scrollTo(2000);
	await expect(tabBar).not.toBeInViewport();
	await expect(button(page, "Show the full header")).toHaveCount(0);
	// Going back to the link by keyboard still shows it.
	await page.getByRole("link", { name: "Mergemap" }).focus();
	await expect(page.getByRole("link", { name: "Mergemap" })).toBeInViewport();
	// Once the text is smaller, the header stays again.
	await page.addStyleTag({ content: "html { font-size: 100% !important }" });
	await expect(button(page, "Show the full header")).toHaveCount(0);
	await scrollTo(600);
	await expect(tabBar).toBeInViewport();
});

const states = (page: Page) => page.locator(".sync-status");
const shares = { isSharing: true, signInNeeded: false, items: [] };

test("C21 each action and the report show the state that the command gives", async ({ page }) => {
	const { command, review } = await serve(page);
	const { snapshotId } = review.manifest;
	const report = { kind: "snapshot", id: snapshotId } as const;
	// The command has an action in its log before any sync has seen it.
	command.setSync((operationIds) => ({
		...shares,
		items: [
			{ ...report, state: "pending" },
			...operationIds.map((id) => ({ kind: "event", id, state: "pending" }) as const),
		],
	}));
	await page.goto(changes);
	const open = button(page, "Unsent work: 1");
	await open.click();
	const dialog = page.getByRole("dialog", { name: "Unsent work" });
	const items = dialog.getByRole("listitem");
	await expect(items).toHaveText(/The report\s*Pending/);
	await page.keyboard.press("Escape");

	await code(page).getByRole("button", { name: "Reviewed", exact: true }).click();
	await expect(code(page).locator(".sync-status")).toHaveText("Pending");
	await expect(button(page, "Unsent work: 2")).toBeVisible();
	command.setSync(() => shares);
	// The page asks again 5 seconds after the last answer.
	await expect(code(page).locator(".sync-status")).toHaveText("Synced", { timeout: 10_000 });
	await expect(page.locator(".top > .sync-status")).toHaveText("Synced");

	command.setSync(([mark = ""]) => ({
		...shares,
		items: [
			{ ...report, state: "failed", reason: "not-on-pull-request" },
			{ kind: "event", id: mark, state: "restricted", reason: "file-not-in-snapshot" },
		],
	}));
	await page.evaluate(() => window.dispatchEvent(new Event("focus")));
	await expect(code(page).locator(".sync-status")).toContainText("Restricted");
	await expect(code(page).locator(".sync-status")).toContainText("a file that this review doesn't");
	await button(page, "Unsent work: 2").click();
	await expect(items.first()).toContainText("Failed");
	await expect(items.first()).toContainText("Push your commits, then run mergemap again.");
	// The command sends by itself.
	await expect(dialog.getByRole("button", { name: /Try again|Discard/ })).toHaveCount(0);
});

test("C21 work that waits for a sign-in says to run the command again", async ({ page }) => {
	const { command } = await serve(page);
	command.setSync(() => ({ ...shares, signInNeeded: true }));
	await page.goto(changes);
	// The run has stopped sending, so a sign-in on its own wouldn't send the work.
	await expect(alert(page, "Your sign-in to Mergemap has ended")).toContainText(
		"Run mergemap again to renew it.",
	);
	await expect(button(page, "Sign in")).toHaveCount(0);
});

for (const [name, isSharing] of [
	["doesn't sync", undefined],
	["doesn't share this checkout", false],
] as const) {
	test(`C21 a command that ${name} shows no state`, async ({ page }) => {
		const { command } = await serve(page);
		if (isSharing !== undefined) {
			command.setSync(() => ({ ...shares, isSharing }));
		}
		const answered = page.waitForResponse((answer) => answer.url().endsWith("/api/local/sync"));
		await page.goto(changes);
		await answered;
		const mark = code(page).getByRole("button", { name: "Reviewed", exact: true });
		await mark.click();
		await expect(mark).toHaveAttribute("aria-pressed", "true");
		await expect(states(page)).toHaveCount(0);
		await expect(page.getByRole("button", { name: /^Unsent work/ })).toHaveCount(0);
	});
}
