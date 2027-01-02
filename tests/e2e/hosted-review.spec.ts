import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";

import { faults, madeUpService } from "../../apps/web/app/review/hosted-support";
import { madeUpCommand } from "../../apps/web/app/review/live-support";
import type { ProviderCheck } from "../../packages/api/src";
import type { Fetch } from "../../packages/api/src/client";
import { files, madeUpReview, movedOn } from "../../packages/api/src/made-up-review";
import type { ApiError, FileChange } from "../../packages/contracts/src";
import { filePatch } from "../../packages/review/src";
import { fileIdsOf, projectSnapshot } from "../../packages/sync/src/project";

// The built app as the hosted service serves it: the page names the hosted provider, and a made-up
// service in the test's own process answers its requests.

type Service = Awaited<ReturnType<typeof madeUpService>>;
/** What serves a page: a service, or the command. */
type Behind = Pick<Service, "signIn"> & { fetch: Fetch };

const reader = `/reviews/rev_1/review-changes?view=tree&file=${files.changed}`;
const gone = "There is no review “rev_1”.";
const tag = '<meta name="mergemap-provider" content="recorded">';
const isSend = ({ method, path }: { method: string; path: string }): boolean =>
	method === "POST" && path.endsWith("/events");
const sendsOf = (service: Service) => service.received.filter(isSend);
/** A read of the review itself, and of nothing in it. */
const readsOf = (service: Service) =>
	service.received.filter(({ path }) => path === "/api/v1/reviews/rev_1");
const noSends =
	(fault: "down" | "lost") =>
	(request: { method: string; path: string }): "down" | "lost" | undefined =>
		isSend(request) ? fault : undefined;

/** Serves the page as one of the providers to every tab of a browser, with a service behind it. */
async function serve(context: BrowserContext, service: Behind, provider = "hosted") {
	await context.route("**/*", async (route) => {
		const request = route.request();
		const { origin, pathname, search } = new URL(request.url());
		if (origin === "https://github.com") {
			// GitHub leads back to the service, which leads to the page that the sign-in named.
			service.signIn("user_1");
			const back = new URL("/sign-in", request.headers().referer ?? home(context));
			await route.fulfill({
				contentType: "text/html",
				body: `<script>location.replace(${JSON.stringify(back.href)})</script>`,
			});
		} else if (pathname.startsWith("/api/")) {
			let answer: Response;
			try {
				answer = await service.fetch(`${pathname}${search}`, {
					method: request.method(),
					headers: { "content-type": request.headers()["content-type"] ?? "" },
					body: request.postData() ?? undefined,
				});
			} catch {
				await route.abort("connectionrefused");
				return;
			}
			await route.fulfill({
				status: answer.status,
				headers: Object.fromEntries(answer.headers),
				body: await answer.text(),
			});
		} else if (request.isNavigationRequest()) {
			const response = await route.fetch();
			const page = await response.text();
			expect(page.split(tag)).toHaveLength(2);
			await route.fulfill({ response, body: page.replace(tag, tag.replace("recorded", provider)) });
		} else {
			await route.continue();
		}
	});
}
/** Where the app is, for a request that names no page it came from. */
const home = (context: BrowserContext): string =>
	context
		.pages()
		.map((page) => page.url())
		.find((url) => url.startsWith("http://127.0.0.1")) ?? "http://127.0.0.1";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const alert = (page: Page, text: string | RegExp) =>
	page.getByRole("alert").filter({ hasText: text });
const code = (page: Page) => page.getByRole("region", { name: "Code diff" });
const dialog = (page: Page) => page.getByRole("dialog");
const note = (page: Page, text: string) => page.locator(".comment-note").filter({ hasText: text });
const editor = (page: Page) => page.getByRole("textbox", { name: "Comment on line 2" });
const status = (page: Page) => page.locator(".top > .sync-status");
const unsent = (page: Page, count: number) => button(page, `Unsent work: ${count}`);

/** Opens the editor on line 2 of the open file, once the page has the line's place. */
async function openEditor(page: Page): Promise<void> {
	const placed = page.waitForResponse(/\/anchor\?/);
	await code(page).getByRole("button", { name: "Comment on line 2", exact: true }).click();
	await placed;
}
/** Writes a comment on line 2 of the open file, and submits it. */
async function comment(page: Page, text: string): Promise<void> {
	await openEditor(page);
	await editor(page).fill(text);
	await button(page, "Add comment").click();
	await expect(note(page, text)).toBeVisible();
}
async function decide(page: Page, text: string): Promise<void> {
	await button(page, "Finish review").click();
	await dialog(page).getByRole("textbox").fill(text);
	await button(page, "Save decision").click();
	await expect(dialog(page)).toHaveCount(0);
}
/** Every text the page's browser keeps in IndexedDB. */
const keptText = (page: Page): Promise<string> =>
	page.evaluate(
		() =>
			new Promise<string>((resolve, reject) => {
				const opening = indexedDB.open("mergemap");
				opening.addEventListener("error", () => reject(opening.error));
				opening.addEventListener("success", () => {
					const names = [...opening.result.objectStoreNames];
					const reading = opening.result.transaction(names);
					const tables = names.map((name) => reading.objectStore(name).getAll());
					reading.addEventListener("abort", () => reject(reading.error));
					reading.addEventListener("complete", () => {
						opening.result.close();
						resolve(JSON.stringify(tables.map(({ result }) => result)));
					});
				});
			}),
	);

test("C1 one built page opens a review under each of the three values", async ({ browser }) => {
	const service = await madeUpService();
	const command = await madeUpCommand();
	const local = { signIn: service.signIn, fetch: command.fetchAs("user_1") };
	for (const [provider, behind, address, title] of [
		["recorded", service, "/reviews/pr-482", "pr-482"],
		["local", local, "/reviews/rev_1", "limit-retries"],
		["hosted", service, "/reviews/rev_1", "limit-retries"],
	] as const) {
		const context = await browser.newContext();
		await serve(context, behind, provider);
		const page = await context.newPage();
		await page.goto(address);
		await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
		await expect(
			page.getByRole("navigation").getByRole("link", { name: "Overview" }),
		).toBeVisible();
		await context.close();
	}
});

test("C2 an address opened directly shows the report and the reviewer's own work", async ({
	context,
	browser,
	page,
}) => {
	const service = await madeUpService();
	await serve(context, service);
	await page.goto(reader);
	await comment(page, "Why 3?");
	await button(page, "Reviewed").click();
	await decide(page, "Good so far.");
	await expect.poll(async () => (await service.events()).length).toBe(3);
	service.received.length = 0;

	const fresh = await browser.newContext();
	await serve(fresh, service);
	const next = await fresh.newPage();
	await next.goto(reader);
	await expect(code(next)).toContainText("export const retries = 3;");
	await expect(note(next, "Why 3?")).toContainText("Synced");
	await expect(button(next, "Reviewed")).toHaveAttribute("aria-pressed", "true");
	await expect(next.locator(".review-decision")).toContainText("Commented at");
	for (const [tab, text] of [
		["Overview", "1 of 3 files reviewed"],
		["Findings", "1 of 1 finding"],
		["Checks", "Mergemap doesn't know its checks"],
		["Commits", "combined patch"],
		["Activity", "Why 3?"],
		["Review changes", "export const retries = 3;"],
	] as const) {
		await next.getByRole("navigation").getByRole("link", { name: tab }).click();
		await expect(next.getByRole("main")).toContainText(text);
	}
	expect(service.received.length).toBeGreaterThan(0);
	expect(service.received.filter(({ path }) => !path.startsWith("/api/v1/"))).toEqual([]);
	await fresh.close();
});

/** The page's finding, and what the reader says of its status. */
function findingOn(page: Page) {
	const detail = page.getByRole("region", { name: "Finding", exact: true });
	return {
		detail,
		status: detail.getByRole("definition").nth(1),
		choose: () => page.getByRole("button", { name: /cites `retries`/ }).click(),
	};
}

test("citations: lines that can't be shown name their file and say why", async ({
	context,
	page,
}) => {
	const service = await madeUpService();
	await serve(context, service);
	const cited = code(page).getByRole("region", { name: "Cited lines" });
	const failWith = (status: number, error: ApiError) =>
		service.failing(({ path }) => (path.includes("/lines?") ? { status, error } : undefined));
	const show = () => page.goto(`/reviews/rev_1/review-changes?file=${files.unchanged}&line=new-1`);

	failWith(404, { code: "unavailable", reason: "missing", message: "It isn't here." });
	await show();
	await expect(cited).toContainText("The text of src/same.ts isn't in this review.");
	failWith(403, { code: "unavailable", reason: "restricted", message: "You can't read this." });
	await show();
	await expect(cited).toContainText("The text of src/same.ts is restricted.");
	failWith(503, { code: "internal_error", message: "GitHub can't be reached." });
	await show();
	await expect(cited.getByRole("alert")).toContainText("These lines couldn't be loaded.");
	service.failing(undefined);
	await cited.getByRole("button", { name: "Try again" }).click();
	await expect(cited.locator("tr[aria-current]")).toContainText('export const name = "same";');
});

test("a deleted file says so, and a link to lines that are too much to read says why", async ({
	context,
	page,
}) => {
	const made = await madeUpReview();
	const [changed] = made.manifest.files;
	if (changed === undefined) {
		throw new Error("The made-up review has no changed file.");
	}
	const own = { ...changed, evidenceIds: [], patch: "complete" as const };
	const deleted: FileChange = {
		...own,
		fileId: "file_deleted",
		oldPath: "src/gone.ts",
		newPath: null,
		newBlob: null,
		newMode: null,
		status: "removed",
	};
	const large: FileChange = {
		...own,
		fileId: "file_large",
		oldPath: "src/large.ts",
		newPath: "src/large.ts",
		oldBlob: "7".repeat(40),
		newBlob: "8".repeat(40),
		patch: "truncated",
	};
	const manifest = { ...made.manifest, files: [...made.manifest.files, deleted, large] };
	const sources = { text: (blob: string) => Promise.resolve(made.texts[blob]) };
	const added = await Promise.all(
		[deleted, large].map((file) => filePatch(file, manifest.comparison.id, sources)),
	);
	const review = { ...made, manifest, patches: [...made.patches, ...added] };
	await serve(context, await madeUpService(review));

	await page.goto("/reviews/rev_1/review-changes?view=tree&file=file_deleted");
	await expect(code(page)).toContainText("This file was deleted.");
	await expect(code(page).locator("tr.is-removed").first()).toBeVisible();
	for (const line of ["new-2", "old-2"]) {
		await page.goto(`/reviews/rev_1/review-changes?view=tree&file=file_large&line=${line}`);
		await expect(code(page)).toContainText("Part of this diff is missing");
		await expect(code(page)).toContainText("The text of src/large.ts isn't in this review.");
	}
});

test("citations: a finding stays resolved", async ({ context, page }) => {
	await serve(context, await madeUpService());
	await page.goto("/reviews/rev_1/findings");
	const { detail, status: standing, choose } = findingOn(page);
	await choose();
	await expect(standing).toHaveText("Open");
	await button(page, "Resolve finding").click();
	await expect(standing).toHaveText("Resolved");
	await expect(detail.locator(".sync-status")).toHaveText("Synced");
	await page.reload();
	await expect(standing).toHaveText("Resolved");
	await button(page, "Reopen finding").click();
	await expect(standing).toHaveText("Open");
	await expect(status(page)).toHaveText("Synced");
	await page.reload();
	await expect(standing).toHaveText("Open");

	await detail.getByRole("link", { name: "changed.ts, old line 2" }).click();
	await expect(code(page).locator("tr[data-cited]")).toContainText("export const retries = 2;");
});

test("citations: a resolve with no connection", async ({ context, page }) => {
	const service = await madeUpService();
	await serve(context, service);
	await page.goto("/reviews/rev_1/findings");
	const { detail, status: standing, choose } = findingOn(page);
	await choose();
	service.failing(noSends("down"));
	await button(page, "Resolve finding").click();
	await expect(standing).toHaveText("Resolved");
	await expect(detail.locator(".sync-status")).toHaveText("Pending");
	await page.reload();
	await expect(standing).toHaveText("Resolved");
	await expect(detail.locator(".sync-status")).toHaveText("Pending");
	await unsent(page, 1).click();
	await expect(dialog(page)).toContainText("A finding resolved");
	await page.keyboard.press("Escape");
	expect(await service.events()).toEqual([]);

	service.failing(undefined);
	await expect(detail.locator(".sync-status")).toHaveText("Synced", { timeout: 15_000 });
	expect((await service.events()).map(({ action }) => action)).toEqual([
		{ kind: "resolve-finding", evidenceId: "ev_1" },
	]);
});

test("C3 each action says pending until the service has it, and then synced", async ({
	context,
	page,
}) => {
	const service = await madeUpService();
	await serve(context, service);
	await page.goto(reader);
	await expect(status(page)).toHaveText("Synced");
	service.failing(noSends("down"));
	await comment(page, "Why 3?");
	await button(page, "Reviewed").click();
	await button(page, "Finish review").click();
	await expect(dialog(page)).toContainText("Your decision is sent to Mergemap.");
	await page.keyboard.press("Escape");
	await decide(page, "Good so far.");
	const places = [
		note(page, "Why 3?"),
		page.locator(".diff-tools"),
		page.locator(".review-decision"),
	];
	for (const place of places) {
		await expect(place).toContainText("Pending");
		await expect(place).not.toContainText("Synced");
	}
	await expect(unsent(page, 3)).toBeVisible();
	service.failing(undefined);
	for (const place of places) {
		await expect(place).toContainText("Synced", { timeout: 15_000 });
		await expect(place).not.toContainText("Pending");
	}
	await expect(status(page)).toHaveText("Synced");
	expect(await service.events()).toHaveLength(3);
});

test("C3 a refused action says why, and Try again sends it", async ({ context, page }) => {
	const service = await madeUpService();
	await serve(context, service);
	await page.goto(reader);
	service.failing((request) => (isSend(request) ? faults.refused : undefined));
	await comment(page, "Why 3?");
	const refused = note(page, "Why 3?");
	await expect(refused).toContainText("Failed");
	await expect(refused).toContainText("The file isn't in this review.");
	await expect(refused).not.toContainText("Synced");
	await expect(alert(page, "Mergemap doesn't have 1 thing you did.")).toBeVisible();
	service.failing(undefined);
	await refused.getByRole("button", { name: "Try again" }).click();
	await expect(refused).toContainText("Synced");
	await expect(page.getByRole("alert")).toHaveCount(0);
	expect(await service.events()).toHaveLength(1);
});

test("C4 withheld names and a patch that may not be read show as restricted", async ({
	context,
	page,
}) => {
	const made = await madeUpReview();
	const local = {
		...made.manifest,
		systems: [{ id: "sys_src", name: "src" }],
		subsystems: [{ id: "sub_src", name: "src files", systemId: "sys_src" }],
		files: made.manifest.files.map((file) => ({ ...file, ownerIds: ["sub_src"] })),
	};
	const projected = await projectSnapshot(
		{ manifest: local, behaviorChanges: [], evidence: made.evidence, patterns: [] },
		local.comparison,
		"metadata-only",
		fileIdsOf(local, local.comparison),
	);
	if ("failed" in projected) {
		throw new Error(projected.failed);
	}
	const { manifest, evidence } = projected;
	const service = await madeUpService({ ...made, manifest, evidence });
	await serve(context, service);
	const [first] = manifest.files;
	service.failing(({ path }) =>
		path.includes("/patch")
			? {
					status: 404,
					error: { code: "unavailable", reason: "restricted", message: "You can't read this." },
				}
			: undefined,
	);
	await page.goto(`/reviews/rev_1/review-changes?view=tree&file=${first?.fileId}`);
	const rows = page.locator(".review-navigator [data-file]");
	await expect(rows).toHaveCount(manifest.files.length);
	for (const [index, row] of (await rows.all()).entries()) {
		await expect(row).toContainText(`Restricted file ${index + 1}`);
	}
	await expect(page.locator(".review-navigator")).toContainText("Restricted system 1");
	await expect(page.locator(".review-progress")).toContainText(`of ${manifest.files.length}`);
	await expect(code(page)).toContainText("This file's name is restricted.");
	await expect(code(page)).toContainText("This diff is restricted.");
	await expect(button(page, "Try again")).toHaveCount(0);
	await page.goto("/reviews/rev_1");
	await expect(page.locator(".overview-counts")).toContainText(`${manifest.files.length} files`);
	await expect(page.locator("body")).not.toContainText(/withheld[-/ ]/i);
});

test("C5 an unsent draft is in its editor after a reload", async ({ context, page }) => {
	await serve(context, await madeUpService());
	await page.goto(reader);
	await code(page).getByRole("button", { name: "Comment on line 2", exact: true }).click();
	await editor(page).fill("Half a thought");
	await expect(page.getByText("Saved in this browser", { exact: true })).toBeVisible();
	await page.reload();
	await code(page).getByRole("button", { name: "Continue your draft on line 2" }).click();
	await expect(editor(page)).toHaveValue("Half a thought");
	expect(await keptText(page)).toContain("Half a thought");
});

const withMark = (texts: Array<string>) => texts.filter((text) => text.includes("MARKED-7f3a"));

test("C6 a draft's text leaves the page only when it's submitted", async ({ context, page }) => {
	const marked = "MARKED-7f3a a private thought";
	const requests: Array<string> = [];
	const printed: Array<string> = [];
	context.on("request", (request) => {
		const { url, method, headers, postData } = {
			url: request.url(),
			method: request.method(),
			headers: JSON.stringify(request.headers()),
			postData: request.postData() ?? "",
		};
		requests.push([method, decodeURIComponent(url), headers, postData].join("\n"));
	});
	page.on("console", (message) => printed.push(message.text()));
	page.on("pageerror", (error) => printed.push(`${error.message}\n${error.stack}`));
	const service = await madeUpService();
	await serve(context, service);
	await page.goto(reader);
	const open = () =>
		code(page)
			.getByRole("button", { name: /(Comment|Continue your draft) on line 2$/ })
			.click();
	await open();
	await editor(page).pressSequentially(marked);
	await expect(page.getByText("Saved in this browser", { exact: true })).toBeVisible();
	await page.reload();
	await open();
	await expect(editor(page)).toHaveValue(marked);
	service.failing(() => "down");
	await button(page, "Reviewed").click();
	await expect(page.locator(".diff-tools")).toContainText("Pending");
	await page.locator("[data-file]").nth(1).click();
	await expect(alert(page, "This diff couldn't be loaded.")).toBeVisible();
	expect(withMark(requests)).toEqual([]);
	expect(withMark(printed)).toEqual([]);
	expect(requests.length).toBeGreaterThan(5);

	service.failing(undefined);
	await page.goto(reader);
	await open();
	await button(page, "Add comment").click();
	await expect(note(page, marked)).toContainText("Synced");
	expect(withMark(requests)).toHaveLength(1);
	expect(withMark(printed)).toEqual([]);
});

test("C7 signing out warns first, and then removes the account's work", async ({
	context,
	page,
}) => {
	const service = await madeUpService();
	await serve(context, service);
	await page.goto(reader);
	service.failing(noSends("down"));
	await comment(page, "Mine, unsent.");
	await expect(unsent(page, 1)).toBeVisible();

	await button(page, "Sign out").click();
	await expect(dialog(page)).toContainText("Mergemap doesn't have 1 thing you wrote or did yet.");
	await button(page, "Stay signed in").click();
	expect(await keptText(page)).toContain("Mine, unsent.");

	service.failing(() => faults.unavailable);
	await button(page, "Sign out").click();
	await button(page, "Sign out and delete").click();
	await expect(alert(page, "You're still signed in")).toBeVisible();
	expect(await keptText(page)).toContain("Mine, unsent.");
	await expect(note(page, "Mine, unsent.")).toBeVisible();

	service.failing(noSends("down"));
	// The start page still leads to it.
	await page.goto("/");
	const waiting = page.getByRole("region", { name: "Reviews with unsent work" });
	await expect(waiting).toContainText("1 thing not on Mergemap yet");
	await waiting.getByRole("link", { name: "rev_1" }).click();
	await expect(page).toHaveURL(/\/reviews\/rev_1/);
	await button(page, "Sign out").click();
	await button(page, "Sign out and delete").click();
	await expect(page).toHaveURL("/sign-in");
	expect(await keptText(page)).not.toContain("Mine");
});

test("C7 a review that was lost goes from two open tabs, and a 503 removes nothing", async ({
	context,
	page,
}) => {
	const service = await madeUpService();
	await serve(context, service);
	const other = await context.newPage();
	for (const tab of [page, other]) {
		await tab.goto(reader);
		await expect(code(tab)).toContainText("retries = 3");
	}
	await code(page).getByRole("button", { name: "Comment on line 2", exact: true }).click();
	await editor(page).fill("Mine, a draft.");
	await expect(page.getByText("Saved in this browser", { exact: true })).toBeVisible();

	service.failing(() => faults.unavailable);
	await button(other, "Reviewed").click();
	await expect(other.locator(".diff-tools")).toContainText("Pending");
	await expect(code(page)).toContainText("retries = 3");
	expect(await keptText(page)).toContain("Mine, a draft.");

	service.failing(undefined);
	service.revoke("user_1");
	await other.locator("[data-file]").nth(1).click();
	for (const tab of [page, other]) {
		await expect(alert(tab, gone)).toBeVisible();
		await expect(tab.locator("body")).not.toContainText(/retries|changed\.ts|Mine/);
	}
	expect(JSON.parse(await keptText(page)).flat()).toEqual([]);
});

test("C8 work done with no connection survives a reload, and one read comes before it's sent", async ({
	context,
	page,
}) => {
	const service = await madeUpService();
	await serve(context, service);
	await page.goto(reader);
	await openEditor(page);
	service.failing(() => "down");
	await editor(page).fill("Written offline.");
	await button(page, "Add comment").click();
	await expect(note(page, "Written offline.")).toContainText("Pending");

	service.failing(noSends("down"));
	service.received.length = 0;
	await page.reload();
	await expect(note(page, "Written offline.")).toContainText("Pending");
	expect(await service.events()).toEqual([]);
	// The page before may still have sent it, or not yet. Only a send after a read is the new page's.
	const sendsOfNewPage = () => {
		const read = service.received.findIndex(({ path }) => path === "/api/v1/reviews/rev_1");
		return read < 0 ? [] : service.received.slice(read).filter(isSend);
	};
	await expect.poll(() => sendsOfNewPage().length, { timeout: 15_000 }).toBeGreaterThan(0);
	service.failing(undefined);
	service.received.length = 0;
	await expect(note(page, "Written offline.")).toContainText("Synced", { timeout: 15_000 });
	expect(readsOf(service)).toHaveLength(1);
	expect(service.received.findIndex(isSend)).toBeGreaterThan(
		service.received.findIndex(({ path }) => path === "/api/v1/reviews/rev_1"),
	);
	expect(await service.events()).toHaveLength(1);
});

test("C9 an action whose answer was lost is on the service once", async ({ context, page }) => {
	const service = await madeUpService();
	await serve(context, service);
	await page.goto(reader);
	service.failing(noSends("lost"));
	await comment(page, "Sent twice.");
	await expect.poll(async () => (await service.events()).length).toBe(1);
	await expect(note(page, "Sent twice.")).toContainText("Pending");
	service.failing(undefined);
	await page.reload();
	await expect(note(page, "Sent twice.")).toContainText("Synced");
	await expect(note(page, "Sent twice.")).toHaveCount(1);
	expect(sendsOf(service).length).toBeGreaterThan(1);
	expect(await service.events()).toHaveLength(1);
});

test("C9 two tabs with five pending actions send five", async ({ context, page }) => {
	const service = await madeUpService();
	await serve(context, service);
	await page.goto(reader);
	service.failing(noSends("down"));
	for (const text of ["One.", "Two.", "Three.", "Four.", "Five."]) {
		await comment(page, text);
	}
	await expect(unsent(page, 5)).toBeVisible();
	const other = await context.newPage();
	await other.goto(reader);
	await expect(unsent(other, 5)).toBeVisible();
	// Both leave first, since a page that goes away while it sends leaves an action to send again.
	await Promise.all([page.goto("about:blank"), other.goto("about:blank")]);
	service.failing(undefined);
	service.received.length = 0;
	await Promise.all([page.goto(reader), other.goto(reader)]);
	for (const tab of [page, other]) {
		await expect(status(tab)).toHaveText("Synced", { timeout: 15_000 });
		await expect(tab.locator(".comment-note")).toHaveCount(5);
	}
	expect(sendsOf(service)).toHaveLength(5);
	expect(await service.events()).toHaveLength(5);
});

test("C10 work on the old revision stays with its text, and isn't sent to the new one", async ({
	context,
	page,
}) => {
	const service = await madeUpService();
	await serve(context, service);
	await page.goto(reader);
	service.failing(noSends("down"));
	await comment(page, "On the old code.");
	await expect(note(page, "On the old code.")).toContainText("Pending");
	service.host.move("rev_1", movedOn(await madeUpReview()));
	service.failing(undefined);
	// The open page keeps the old code, and says so.
	await page.evaluate(() => window.dispatchEvent(new Event("online")));
	await expect(alert(page, "This review has moved on since this page opened")).toBeVisible();
	await expect(code(page)).toContainText("retries = 3");
	service.received.length = 0;

	await page.goto("/reviews/rev_1");
	await unsent(page, 1).click();
	const item = dialog(page).getByRole("listitem");
	await expect(item).toContainText("On the old code.");
	await expect(item).toContainText("Failed");
	await expect(item).toContainText("moved to another revision before this was sent");
	await expect(item.getByRole("button", { name: "Try again" })).toHaveCount(0);
	await expect(item.getByRole("button", { name: "Copy text" })).toBeVisible();
	expect(sendsOf(service)).toEqual([]);
	expect(await service.events()).toEqual([]);
	await item.getByRole("button", { name: "Discard" }).click();
	await expect(dialog(page)).toContainText("Everything you did here is synced.");
	// Inkline has an announcer of its own beside it.
	await expect(dialog(page).locator("p[role=status]")).toBeFocused();

	// The address of the old revision still opens it, and the page names the head it had.
	await page.goto(`${reader}&comparison=cmp_1`);
	await expect(page.getByRole("banner")).toContainText("ccccccc");
	await expect(code(page)).toContainText("retries = 3");
	await expect(page).toHaveURL(/comparison=cmp_1/);

	// One the review never had says so, and leads to the review as it is now.
	await page.goto("/reviews/rev_1/overview?comparison=cmp_0");
	await expect(alert(page, "This review has no comparison “cmp_0”.")).toBeVisible();
	await page.getByRole("link", { name: "Open it as it is now" }).click();
	await expect(page).toHaveURL(/comparison=cmp_2/);
	await expect(page.locator(".overview-counts")).toBeVisible();
});

test("earlier: C11 a comment typed before the review moved on is there, whole, on the later comparison", async ({
	context,
	page,
}) => {
	const service = await madeUpService();
	await serve(context, service);
	await page.goto(reader);
	await openEditor(page);
	await editor(page).fill("Why 3?");
	service.host.move("rev_1", movedOn(await madeUpReview()));
	const whole = "Why 3?\n\nIt was two before, and “run” still follows it.";
	await editor(page).fill(whole);
	await expect.poll(() => keptText(page)).toContain("still follows it.");

	await page.goto("/reviews/rev_1");
	await expect(page).toHaveURL(/comparison=cmp_2/);
	await unsent(page, 1).click();
	const item = dialog(page).getByRole("listitem");
	await expect(item).toContainText("Draft on changed.ts, line 2, on an earlier revision");
	await expect(item.locator(".row-text")).toHaveText(whole, { useInnerText: true });
});

test("C11 a viewer with no session signs in and is back at the address", async ({
	context,
	page,
}) => {
	const service = await madeUpService({ ...(await madeUpReview("team/rev_1")) });
	service.signIn(undefined);
	await serve(context, service);
	const address = `/reviews/team%2Frev_1/review-changes?file=${files.changed}&view=tree`;
	await page.goto(address);
	await expect(page).toHaveURL("/sign-in");
	await button(page, "Sign in with GitHub").click();
	await expect(code(page)).toContainText("retries = 3");
	const { pathname, searchParams } = new URL(page.url());
	expect(pathname).toBe("/reviews/team%2Frev_1/review-changes");
	expect(searchParams.get("file")).toBe(files.changed);
	expect(searchParams.get("view")).toBe("tree");
});

test("C11 a session that's refused right after a sign-in stops at the sign-in page", async ({
	context,
	page,
}) => {
	const service = await madeUpService();
	await serve(context, service);
	service.failing(({ path }) => (path.startsWith("/api/v1/") ? faults.noSession : undefined));
	await page.goto(reader);
	await expect(page).toHaveURL("/sign-in");
	await button(page, "Sign in with GitHub").click();
	await expect.poll(() => readsOf(service).length).toBe(2);
	await expect(page).toHaveURL("/sign-in");
	await expect(button(page, "Sign in with GitHub")).toBeVisible();
	await page.waitForTimeout(1000);
	expect(readsOf(service)).toHaveLength(2);
});

test("C11 a failed sign-in says why, and never in the address's own words", async ({
	context,
	page,
}) => {
	const service = await madeUpService();
	service.signIn(undefined);
	await serve(context, service);
	await page.goto("/sign-in?error=access_denied&error_description=Call+this+number");
	await expect(alert(page, "You didn't let Mergemap sign you in")).toBeVisible();
	await expect(page.locator("body")).not.toContainText("Call this number");
	await page.goto("/sign-in?error=a_code_of_tomorrow");
	await expect(alert(page, "for a reason this page doesn't know")).toBeVisible();
	await page.goto("/");
	await page.getByRole("link", { name: "Sign in" }).click();
	await expect(page.getByRole("heading", { name: "Sign in to Mergemap" })).toBeVisible();
});

test("C11 a session that ends leaves the page, and offers the sign-in", async ({
	context,
	page,
}) => {
	const service = await madeUpService();
	await serve(context, service);
	await page.goto(reader);
	await expect(code(page)).toContainText("retries = 3");
	await openEditor(page);
	service.signIn(undefined);
	await editor(page).fill("Still here.");
	await button(page, "Add comment").click();
	await expect(alert(page, "Your session has ended")).toBeVisible();
	await expect(note(page, "Still here.")).toContainText("Pending");
	await expect(code(page)).toContainText("retries = 3");
	await alert(page, "Your session has ended").getByRole("button", { name: "Sign in" }).click();
	await button(page, "Sign in with GitHub").click();
	await expect(note(page, "Still here.")).toContainText("Synced");
	expect(await service.events()).toHaveLength(1);
});

const pullRequest = {
	id: "pull_7",
	number: 7,
	title: "Limit the retries",
	intent: "",
	author: "someone",
	openedAt: "2026-01-05T10:00:00Z",
	commitsUrl: "https://github.com/example/example/pull/7/commits",
};

test("C12 checks and commits that nobody could read say so", async ({ context, page }) => {
	const service = await madeUpService(undefined, { pullRequest, checks: null, commits: null });
	await serve(context, service);
	await page.goto("/reviews/rev_1/checks");
	await expect(page.getByRole("main")).toContainText(
		"Mergemap can't read this pull request's checks yet.",
	);
	await page.goto("/reviews/rev_1/commits");
	await expect(page.getByRole("main")).toContainText(
		"Mergemap couldn't read this pull request's commits.",
	);
});

test("C12 a list of commits links to no comparison of its own", async ({ context, page }) => {
	const commits = ["1", "2"].map((digit) => ({
		id: digit.repeat(40),
		comparisonId: `cmp_commit_${digit}`,
		title: `Commit number ${digit}`,
		author: "someone",
		committedAt: "2026-01-05T10:00:00Z",
	}));
	await serve(context, await madeUpService(undefined, { pullRequest, commits }));
	await page.goto("/reviews/rev_1/commits");
	const list = page.getByRole("list", { name: "Commits" });
	await expect(list.getByRole("listitem")).toHaveCount(2);
	await expect(list).toContainText("Commit number 1");
	await expect(list.locator('a[href*="comparison="]')).toHaveCount(0);
	await page.goto("/reviews/rev_1/activity");
	await expect(page.getByRole("main")).toContainText("Nothing has happened here yet.");
});

test("C12 a 503 offers another try, and a 429 says how long to wait", async ({ context, page }) => {
	const service = await madeUpService();
	await serve(context, service);
	service.failing(() => faults.unavailable);
	await page.goto("/reviews/rev_1");
	await expect(alert(page, "GitHub can't be reached right now.")).toBeVisible();
	service.failing(() => faults.tooMany);
	await page.getByRole("link", { name: "Try again" }).click();
	await expect(alert(page, "Wait 30 seconds, then try again.")).toBeVisible();
	service.failing(undefined);
	await page.getByRole("link", { name: "Try again" }).click();
	await expect(page.locator(".overview-counts")).toBeVisible();
});

test("C13 the decision's dialog names the commit it's on", async ({ page }) => {
	await page.goto("/reviews/pr-482/commits");
	await page.getByRole("list", { name: "Commits" }).getByRole("link").nth(2).click();
	await button(page, "Finish review").click();
	await expect(dialog(page)).toContainText(
		"This decision is on commit 3 of 7, and not on the whole pull request.",
	);
	await page.goto("/reviews/pr-482/review-changes");
	await button(page, "Finish review").click();
	await expect(dialog(page)).toContainText("Nothing is sent to GitHub.");
	await expect(dialog(page)).not.toContainText("This decision is on");
});

test("C3 a decision being typed outlasts what the queue sends meanwhile", async ({
	context,
	page,
}) => {
	const service = await madeUpService();
	await serve(context, service);
	await page.goto(reader);
	await decide(page, "First words.");
	await expect.poll(async () => (await service.events()).length).toBe(1);
	service.failing(noSends("down"));
	await button(page, "Reviewed").click();
	await expect(page.locator(".diff-tools")).toContainText("Pending");
	await button(page, "Update decision").first().click();
	const box = dialog(page).getByRole("textbox");
	await box.fill("A longer text, still being typed");
	service.failing(undefined);
	await expect.poll(async () => (await service.events()).length, { timeout: 15_000 }).toBe(2);
	await page.waitForTimeout(500);
	expect(await box.inputValue()).toBe("A longer text, still being typed");
	// Saved, it's what the dialog starts from.
	await dialog(page).getByRole("button", { name: "Update decision" }).click();
	await expect(dialog(page)).toHaveCount(0);
	await button(page, "Update decision").first().click();
	await expect(box).toHaveValue("A longer text, still being typed");
});

test("C3 a late answer for another review leaves the open one's states alone", async ({
	context,
	page,
}) => {
	const one = await madeUpService();
	const two = await madeUpService(await madeUpReview("rev_2"));
	let isHeld = true;
	await serve(context, {
		signIn: one.signIn,
		fetch: async (url, init) => {
			if (url === "/api/v1/reviews/rev_1") {
				await expect.poll(() => isHeld, { timeout: 20_000 }).toBe(false);
			}
			return (url.includes("rev_2") ? two : one).fetch(url, init);
		},
	});
	two.failing(noSends("down"));
	await page.goto(reader.replace("rev_1", "rev_2"));
	await comment(page, "Not sent yet.");
	await expect(note(page, "Not sent yet.")).toContainText("Pending");
	// The first review is slow to open, so the reviewer goes back to the second.
	await page.goto("/reviews/rev_1");
	await page.getByRole("link", { name: "Mergemap", exact: true }).click();
	await page.getByRole("link", { name: "rev_2" }).click();
	await expect(unsent(page, 1)).toBeVisible();
	const late = page.waitForResponse(/reviews\/rev_1$/);
	isHeld = false;
	await late;
	await page.waitForTimeout(500);
	expect(await two.events()).toEqual([]);
	await page.getByRole("navigation").getByRole("link", { name: "Activity" }).click();
	await expect(page.getByRole("main")).toContainText("Not sent yet.");
	await expect(page.getByRole("main")).toContainText("Pending");
	await expect(unsent(page, 1)).toBeVisible();
});

test("C11 a sign-in that gets no answer says so", async ({ context, page }) => {
	const service = await madeUpService();
	service.signIn(undefined);
	await serve(context, {
		signIn: service.signIn,
		fetch: (url, init) =>
			url.includes("/sign-in/") ? new Promise<Response>(() => {}) : service.fetch(url, init),
	});
	await page.goto("/sign-in");
	await button(page, "Sign in with GitHub").click();
	await expect(page.getByRole("alert")).toBeVisible({ timeout: 15_000 });
});

test("C3 the dialog follows a decision of another tab, until something is typed in it", async ({
	context,
	page,
}) => {
	const service = await madeUpService();
	await serve(context, service);
	const other = await context.newPage();
	for (const tab of [page, other]) {
		await tab.goto(reader);
		await expect(button(tab, "Finish review")).toBeVisible();
	}
	await decide(other, "From the other tab.");
	await button(page, "Update decision").first().click();
	const box = dialog(page).getByRole("textbox");
	await expect(box).toHaveValue("From the other tab.");
	await box.fill("Typed here.");
	await button(other, "Update decision").first().click();
	await dialog(other).getByRole("textbox").fill("Changed again.");
	await dialog(other).getByRole("button", { name: "Update decision" }).click();
	await expect.poll(async () => (await service.events()).length).toBe(2);
	await expect(status(page)).toHaveText("Synced");
	await page.keyboard.press("Escape");
	await page.getByRole("navigation").getByRole("link", { name: "Activity" }).click();
	await expect(page.getByRole("main")).toContainText("Changed again.");
	await page.getByRole("navigation").getByRole("link", { name: "Review changes" }).click();
	await button(page, "Update decision").first().click();
	await expect(box).toHaveValue("Typed here.");
});

test("C3 a decision that was only chosen outlasts one that another tab saves", async ({
	context,
	page,
}) => {
	const service = await madeUpService();
	await serve(context, service);
	const other = await context.newPage();
	for (const tab of [page, other]) {
		await tab.goto(reader);
		await expect(button(tab, "Finish review")).toBeVisible();
	}
	await button(page, "Finish review").click();
	const choice = dialog(page).getByRole("radio", { name: "Request changes" });
	await choice.check();
	await decide(other, "From the other tab.");
	// The dialog has the other tab's decision once it offers to update it.
	await expect(dialog(page).getByRole("button", { name: "Update decision" })).toBeVisible();
	await expect(choice).toBeChecked();
	await expect(dialog(page).getByRole("textbox")).toHaveValue("");
});

/** Each tab, and its path in a review's address. */
const tabs = ["overview", "review-changes", "findings", "checks", "commits", "activity"];
const filesMessage = /This review isn't complete|weren't compared|The same files as GitHub/;

/** Serves a review with what the service says of its files. */
async function serveChecked(context: BrowserContext, providerCheck?: ProviderCheck) {
	await serve(context, await madeUpService(undefined, { providerCheck }));
}
async function openTab(page: Page, tab: string): Promise<void> {
	await page.goto(`/reviews/rev_1/${tab}`);
	await expect(page.getByRole("heading", { level: 2 }).first()).toBeAttached();
}

test("C10 provider check: every tab warns of the paths that the review lacks", async ({
	context,
	page,
}) => {
	const totals = { files: 6, added: 4, removed: 2 };
	await serveChecked(context, { kind: "incomplete", ...totals, missing: 3 });
	for (const tab of tabs) {
		await openTab(page, tab);
		await expect(alert(page, filesMessage)).toHaveText(
			"This review isn't complete. GitHub lists 3 changed paths that it lacks, so check the pull request on GitHub before you decide.",
		);
		await expect(page.getByText(filesMessage)).toHaveCount(1);
	}
});

test("C10 provider check: every tab says why the files weren't compared, with no alarm", async ({
	context,
	page,
}) => {
	await serveChecked(context, { kind: "unchecked", reason: "too-large" });
	for (const tab of tabs) {
		await openTab(page, tab);
		await expect(page.locator(".alerts").getByText(filesMessage)).toHaveText(
			"This review's files weren't compared with GitHub's list, because GitHub lists only 3,000 files.",
		);
		await expect(page.getByText(filesMessage)).toHaveCount(1);
		await expect(page.getByRole("alert")).toHaveCount(0);
	}
});

test("C10 provider check: only Overview's counts say that the files are the same", async ({
	context,
	page,
}) => {
	await serveChecked(context, { kind: "complete", files: 340, added: 14_074, removed: 3247 });
	for (const tab of tabs) {
		await openTab(page, tab);
		await expect(page.getByText(filesMessage)).toHaveCount(tab === "overview" ? 1 : 0);
	}
	await openTab(page, "overview");
	await expect(page.locator(".overview-counts").getByText(filesMessage)).toHaveText(
		"The same files as GitHub: 340 files, +14,074 −3,247",
	);
});

test("C10 provider check: a review with none says nothing of it", async ({ context, page }) => {
	await serveChecked(context);
	for (const tab of tabs) {
		await openTab(page, tab);
		await expect(page.getByText(filesMessage)).toHaveCount(0);
	}
});
