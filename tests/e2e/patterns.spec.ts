import { readdirSync, readFileSync } from "node:fs";

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { madeUpService } from "../../apps/web/app/review/hosted-support";
import { madeUpCommand } from "../../apps/web/app/review/live-support";
import type { ReviewContent } from "../../packages/api/src";
import type { Fetch } from "../../packages/api/src/client";
import { madeUpReview } from "../../packages/api/src/made-up-review";
import type { MemoryReview } from "../../packages/api/src/memory-host";
import type { Pattern, ReviewAction, SnapshotManifest } from "../../packages/contracts/src";
import { filePatch, isActive, manifestDigest } from "../../packages/review/src";
import { goBackTo, tabTo } from "./keyboard";

// Patterns on a local and on a shared review, which a made-up command and a made-up service in the
// test's own process serve. Both have the recorded review of 340 files, where one group has 131
// matches and the other 33 and two near-matches.

const fixture = (path: string) => new URL(`../../fixtures/scale/patterns/${path}`, import.meta.url);
const read = (path: string) => JSON.parse(readFileSync(fixture(path), "utf8"));
const manifest: SnapshotManifest = read("snapshot-manifest.json");
/** The files that each gain a link to a guide. */
const guides: Pattern = read("pattern/insert-lines.json");
/** The files whose links to the index each change, and two that change more than that. */
const index: Pattern = read("pattern/replace-text.json");
const byHand = "file_output_042";

const desktop = { width: 1440, height: 900 };
const phone = { width: 390, height: 844 };
const sizes = Object.entries({ desktop, phone });
const address = (pattern?: Pattern) =>
	`/reviews/rev_1/review-changes?view=patterns${pattern ? `&pattern=${encodeURIComponent(pattern.id)}` : ""}`;

/** The text of every recorded file, by its blob. */
const texts = Object.fromEntries(
	(["base", "head"] as const).flatMap((side) => {
		const isOld = side === "base";
		const blobs = new Map(
			manifest.files.map((file) =>
				isOld ? [file.oldPath, file.oldBlob] : [file.newPath, file.newBlob],
			),
		);
		const entries = readdirSync(fixture(`source/${side}`), { recursive: true, encoding: "utf8" });
		return entries.flatMap((path) => {
			const blob = blobs.get(path);
			return blob ? [[blob, readFileSync(fixture(`source/${side}/${path}`), "utf8")]] : [];
		});
	}),
);

/** The diff of every recorded file, made once. */
const patches = Promise.all(
	manifest.files.map((file) =>
		filePatch(file, manifest.comparison.id, { text: async (blob) => texts[blob] }),
	),
);

/** The recorded review, as a command or a service holds it. */
async function recorded(patterns = [guides, index]): Promise<MemoryReview> {
	const made = await madeUpReview();
	return { ...made, manifest, patches: await patches, evidence: [], texts, patterns };
}

interface Behind {
	fetch: Fetch;
}
/** Serves the page as one of the providers, with what answers its requests behind it. */
async function serve(page: Page, { fetch }: Behind, provider: "local" | "hosted"): Promise<void> {
	await page.route("**/*", async (route) => {
		const request = route.request();
		const { pathname, search } = new URL(request.url());
		if (request.isNavigationRequest()) {
			const response = await route.fetch();
			const body = (await response.text()).replace('content="recorded"', `content="${provider}"`);
			return route.fulfill({ response, body });
		}
		if (!pathname.startsWith("/api/")) {
			return route.continue();
		}
		const answer = await fetch(`${pathname}${search}`, {
			method: request.method(),
			headers: { "content-type": request.headers()["content-type"] ?? "" },
			body: request.postData() ?? undefined,
		});
		return route
			.fulfill({
				status: answer.status,
				contentType: "application/json",
				body: await answer.text(),
			})
			.catch(() => {});
	});
}
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

const markByHand: ReviewAction = {
	kind: "mark-file",
	fileId: byHand,
	contextDigest: read(`review-mark/${byHand}.json`).contextDigest,
};
/** Does something on a review beside the page. */
async function act(fetch: Fetch, action: ReviewAction): Promise<void> {
	const answer = await fetch("/api/v1/reviews/rev_1/events", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			operationId: crypto.randomUUID(),
			snapshotId: manifest.snapshotId,
			action,
		}),
	});
	expect(answer.ok).toBe(true);
}
type Made = Pick<Awaited<ReturnType<typeof madeUpService>>, "host" | "received">;
/** The files with an active mark where the review is kept. */
async function markedIn({ host }: Made): Promise<Array<string>> {
	const review = await host.review({ id: "user_1" }, "rev_1");
	return (review?.marks ?? []).filter(isActive).map(({ fileId }) => fileId);
}
/** What the page asked to be done, in order. */
const actionsIn = ({ received }: Made): Array<ReviewAction> =>
	received
		.filter(({ method, path }) => method === "POST" && path.endsWith("/events"))
		.map(({ body }) => (body as { action: ReviewAction }).action);

/** The recorded review in a command, with one file of the large group marked by hand. */
async function onLocal(page: Page, review?: MemoryReview) {
	const command = await madeUpCommand(review ?? (await recorded()));
	const fetch = command.fetchAs("user_1");
	await act(fetch, markByHand);
	command.received.length = 0;
	await serve(page, { fetch }, "local");
	return command;
}
/** The same in a service that takes the marks of groups. A test can hold its answers to actions back. */
async function onHosted(
	page: Page,
	{ review, about }: { review?: MemoryReview; about?: Partial<ReviewContent> } = {},
) {
	const service = await madeUpService(review ?? (await recorded()), about);
	service.sayMarksGroups(true);
	await act(service.fetch, markByHand);
	service.received.length = 0;
	let held: Promise<void> | undefined;
	const fetch: Fetch = async (url, init) => {
		if (init?.method === "POST" && url.endsWith("/events")) {
			await held;
		}
		return service.fetch(url, init);
	};
	await serve(page, { fetch }, "hosted");
	return {
		...service,
		/** Holds every action back from now on. Calling what it gives lets them through. */
		hold() {
			const gate = new EventTarget();
			held = new Promise((resolve) => {
				gate.addEventListener("open", () => resolve());
			});
			return () => gate.dispatchEvent(new Event("open"));
		},
	};
}

const button = (page: Page | Locator, name: string | RegExp) =>
	page.getByRole("button", { name, exact: true });
const navigator = (page: Page) => page.getByRole("navigation", { name: "Review navigator" });
const group = (page: Page, { id }: Pattern) => navigator(page).locator(`[data-pattern="${id}"]`);
const rowOf = (page: Page, pattern: Pattern) => group(page, pattern).locator("h3 button");
const groupView = (page: Page) => page.locator(".group-reader");
const code = (page: Page) => page.getByRole("region", { name: "Code diff" });
const dialog = (page: Page) => page.getByRole("dialog");
const status = (page: Page) => page.locator(".review-status");
const progress = (page: Page) => page.locator(".review-progress");
const parameter = (page: Page, name: string) => new URL(page.url()).searchParams.get(name);
const expectProgress = (page: Page, count: number, total = 340) =>
	expect(progress(page)).toContainText(`${count} of ${total}`);

async function open(page: Page, pattern?: Pattern): Promise<void> {
	await page.goto(address(pattern));
	await expect(page.locator(".review-columns")).toBeVisible();
	await expect(page.getByText("Loading the diff…")).toHaveCount(0);
}

test("group: C1 each group shows its files and its occurrences, closed and open", async ({
	page,
}) => {
	await onLocal(page);
	await open(page);
	for (const [pattern, totals] of [
		[guides, "131 files, 178 occurrences"],
		[index, "33 files, 304 occurrences"],
	] as const) {
		await expect(rowOf(page, pattern)).toHaveAttribute("aria-expanded", "false");
		await expect(rowOf(page, pattern)).toContainText(totals);
		await rowOf(page, pattern).click();
		await expect(rowOf(page, pattern)).toHaveAttribute("aria-expanded", "true");
		await expect(rowOf(page, pattern)).toContainText(totals);
		await expect(groupView(page)).toContainText(totals);
	}
});

for (const [size, viewport] of sizes) {
	test(`group: C2 an open group shows one file's change and leads to its full diff, on a ${size}`, async ({
		page,
	}) => {
		await page.setViewportSize(viewport);
		await onLocal(page);
		await open(page);
		const toView = button(page, "Read this change");
		const view = groupView(page);
		for (const time of ["first", "again"]) {
			if (time === "first") {
				await rowOf(page, guides).click();
			}
			if (size === "phone") {
				await expect(view).toBeHidden();
				await toView.click();
			} else {
				await expect(toView).toBeHidden();
			}
			await expect(view.getByRole("heading", { level: 4 })).toContainText(
				"examples/case-001/expected.txt",
			);
			await expect(view.locator("tr.is-added").first()).toContainText(
				"guide: ../../docs/guides/guide-",
			);
			await button(view, "Open its full diff").click();
			await expect.poll(() => parameter(page, "file")).toBe("file_output_001");
			await expect(code(page).locator(".diff-path")).toHaveAttribute(
				"title",
				"examples/case-001/expected.txt",
			);
			// Back is the group again, with the same file.
			await page.goBack();
			await expect(view).toBeVisible();
			if (size === "phone") {
				await button(page, "Show the navigator").click();
				await expect(rowOf(page, guides)).toBeInViewport();
			}
		}
		// A line of it is the place in the full diff.
		if (size === "phone") {
			await toView.click();
		}
		await view
			.getByRole("button", { name: /^Line \d+$/ })
			.first()
			.click();
		await expect.poll(() => parameter(page, "line")).toMatch(/^new-\d+$/);
		await expect(code(page).locator("tr[data-cited], tr:focus, tr.is-cited").first()).toBeVisible();
	});
}

test("group: C3 every match has its occurrences, and every near-match its reason", async ({
	page,
}) => {
	await onLocal(page);
	for (const pattern of [guides, index]) {
		await open(page, pattern);
		const shown = group(page, pattern);
		await shown.locator("summary").click();
		const rows = shown.locator("details [data-file]");
		await expect(rows).toHaveCount(pattern.matches.length);
		const said = await rows.evaluateAll((all) =>
			all.map((row) => [
				row.getAttribute("data-file"),
				/(\d+) places?\b/.exec(row.textContent ?? "")?.[1],
			]),
		);
		expect(Object.fromEntries(said)).toEqual(
			Object.fromEntries(
				pattern.matches.map(({ fileId, occurrences }) => [fileId, String(occurrences)]),
			),
		);
		const others = shown.locator(":scope .nav-group > ul [data-file]");
		await expect(others).toHaveCount(pattern.exceptions.length);
		for (const [at, { fileId, reason }] of pattern.exceptions.entries()) {
			await expect(others.nth(at)).toHaveAttribute("data-file", fileId);
			await expect(others.nth(at)).toContainText(reason);
			await expect(shown.locator(`details [data-file="${fileId}"]`)).toHaveCount(0);
		}
	}
	expect(index.exceptions.map(({ fileId }) => fileId)).toEqual(["file_page_012", "file_page_027"]);
});

test("group: C4 the confirmation counts and lists every file, whatever a search leaves", async ({
	page,
}) => {
	await onLocal(page);
	const counts = () =>
		dialog(page)
			.locator("dl")
			.evaluate((list) =>
				Object.fromEntries(
					[...list.querySelectorAll("dt")].map((label) => [
						label.textContent,
						label.nextElementSibling?.textContent,
					]),
				),
			);
	const expected = {
		"In the group": "131 files",
		"Already reviewed": "1 file",
		"New marks": "130",
		"Not in the group": "0 files",
	};
	const note = "The search and filters don't change what's marked.";
	await open(page, guides);
	await button(page, "Review as a group: 130 files").click();
	expect(await counts()).toEqual(expected);
	await expect(dialog(page)).not.toContainText(note);
	const paths = manifest.files
		.filter(({ fileId }) => fileId !== byHand)
		.filter(({ fileId }) => guides.matches.some((match) => match.fileId === fileId))
		.map(({ newPath }) => newPath);
	const listed = dialog(page).locator("details", { hasText: "To be marked: 130 files" });
	await listed.locator("summary").click();
	expect((await listed.locator("li").allTextContents()).sort()).toEqual(paths.sort());
	await button(page, "Cancel").click();

	await page.getByRole("searchbox", { name: "Search files and behavior" }).fill("case-001");
	await expect(group(page, guides).locator("[data-file]")).toHaveCount(1);
	await button(page, "Review as a group: 130 files").click();
	expect(await counts()).toEqual(expected);
	await expect(dialog(page)).toContainText(note);
});

test("group: C5 confirming marks the other 130, and undo leaves the one made by hand", async ({
	page,
}) => {
	const command = await onLocal(page);
	await open(page, guides);
	await expectProgress(page, 1);
	await button(page, "Review as a group: 130 files").click();
	await button(page, "Mark 130 files as reviewed").click();
	await expectProgress(page, 131);
	await expect(status(page)).toHaveText("130 files marked as reviewed.");
	expect(await markedIn(command)).toHaveLength(131);
	await expect(button(page, "Undo 130 marks")).toBeFocused();
	await button(page, "Undo 130 marks").click();
	await expectProgress(page, 1);
	expect(await markedIn(command)).toEqual([byHand]);
	await expect(button(page, "Review as a group: 130 files")).toBeFocused();
});

test("group: C6 the marks of a group and their undo are still there after a reload", async ({
	page,
}) => {
	const command = await onLocal(page);
	await open(page, guides);
	await button(page, "Review as a group: 130 files").click();
	await button(page, "Mark 130 files as reviewed").click();
	await expectProgress(page, 131);
	await page.reload();
	await expectProgress(page, 131);
	await button(page, "Undo 130 marks").click();
	await expectProgress(page, 1);
	expect(await markedIn(command)).toEqual([byHand]);
});

/**
 * The group of 33 without its first file, as it is once that file has another change. A group keeps
 * its ID on one comparison, and gets another on the next.
 */
async function oneShorter(comparisonId: string): Promise<Pattern> {
	const [gone, ...matches] = index.matches;
	const now: Pattern = {
		...index,
		id: index.id.replace(index.comparisonId, comparisonId),
		comparisonId,
		matches,
		exceptions: [
			...index.exceptions,
			{ fileId: gone?.fileId ?? "", reason: index.exceptions[0]?.reason ?? "" },
		],
	};
	return { ...now, manifestDigest: await manifestDigest(now, manifest.files) };
}
const sameComparison: SnapshotManifest = { ...manifest, snapshotId: "snap_later" };
const pushed: SnapshotManifest = {
	...sameComparison,
	comparison: { ...manifest.comparison, id: "cmp_later", head: "d".repeat(40) },
};
const notMarked =
	"This group changed before Mergemap had your marks, so none of its files were marked.";
for (const [what, now] of [
	["a new comparison", pushed],
	["a new snapshot", sameComparison],
	["a new digest on the same snapshot", undefined],
] as const) {
	test(`group: C7 a shared group that changed, by ${what}, marks nothing and leads to the current one`, async ({
		page,
	}) => {
		const review = await recorded();
		const service = await onHosted(page, { review });
		await open(page, index);
		// Whatever the bar says from here on, also for a moment.
		await page.evaluate(() => {
			const { dataset } = document.documentElement;
			const bar = document.querySelector(".review-status");
			new MutationObserver(() => {
				dataset.said = `${dataset.said ?? ""}|${bar?.textContent}`;
			}).observe(bar ?? document, { childList: true, characterData: true, subtree: true });
		});
		const letThrough = service.hold();
		const current = await oneShorter(now?.comparison.id ?? manifest.comparison.id);
		review.patterns?.splice(0, 2, { ...guides, comparisonId: current.comparisonId }, current);
		if (now !== undefined) {
			service.host.move("rev_1", now);
		}
		await button(page, "Review as a group: 33 files").click();
		await button(page, "Mark 33 files as reviewed").click();
		await expectProgress(page, 34);
		await expect(status(page)).toHaveText("Sending 33 marks to Mergemap.");

		letThrough();
		const alert = navigator(page).getByRole("alert").filter({ hasText: notMarked });
		await expect(alert).toHaveCount(1);
		await expect(group(page, index).getByRole("alert")).toHaveCount(1);
		await expect(groupView(page)).toContainText(notMarked);
		await expect(alert.getByRole("button")).toHaveText(["Open the group as it is now"]);
		await expectProgress(page, 1);
		const said = await page.evaluate(() => document.documentElement.dataset.said);
		expect(said).toContain("Sending 33 marks");
		expect(said).not.toContain("marked as reviewed");
		expect(await markedIn(service)).not.toContain("file_page_002");

		await button(alert, "Open the group as it is now").click();
		await expect.poll(() => parameter(page, "pattern")).toBe(current.id);
		await expect(rowOf(page, current)).toContainText("32 files");
		await expect(page.getByText(notMarked)).toHaveCount(0);
		await button(page, "Review as a group: 32 files").click();
		await button(page, "Mark 32 files as reviewed").click();
		await expect(status(page)).toHaveText("32 files marked as reviewed.");
		expect(await markedIn(service)).not.toContain("file_page_001");
		expect(await markedIn(service)).toContain("file_page_002");
	});
}

test("group: C7 a shared group that isn't listed any more says so at the top of the list", async ({
	page,
}) => {
	const review = await recorded();
	const service = await onHosted(page, { review });
	await open(page, index);
	review.patterns?.splice(1, 1, await oneShorter(manifest.comparison.id));
	await button(page, "Review as a group: 33 files").click();
	await button(page, "Mark 33 files as reviewed").click();
	const alert = navigator(page).getByRole("alert").filter({ hasText: notMarked });
	await expect(alert).toHaveCount(1);
	await page.reload();
	await expect(rowOf(page, index)).toContainText("32 files");
	await expect(alert).toHaveCount(1);
	await expect(group(page, index).getByRole("alert")).toHaveCount(0);
	await button(alert, "Open the group as it is now").click();
	await expect(alert).toHaveCount(0);
	await expect(navigator(page).locator("[data-pattern]")).toHaveCount(2);
	expect(await markedIn(service)).toEqual([byHand]);
});

test("group: C7 pressing a button of a group twice does its work once", async ({ page }) => {
	const service = await onHosted(page);
	await open(page, index);
	await button(page, "Review as a group: 33 files").click();
	await button(page, "Mark 33 files as reviewed").evaluate((element: HTMLElement) => {
		element.click();
		element.click();
	});
	await expect(status(page)).toHaveText("33 files marked as reviewed.");
	await button(page, "Undo 33 marks").evaluate((element: HTMLElement) => {
		element.click();
		element.click();
	});
	await expect(status(page)).toHaveText("The marks of 33 files were removed.");
	expect(actionsIn(service).map(({ kind }) => kind)).toEqual(["mark-group", "undo-group"]);
});

test("group: C7 a local group that changed marks nothing, and opens as it is now", async ({
	page,
}) => {
	const review = await recorded();
	const command = await onLocal(page, review);
	await open(page, index);
	await button(page, "Review as a group: 33 files").click();
	const current = await oneShorter(manifest.comparison.id);
	review.patterns?.splice(1, 1, current);
	await button(page, "Mark 33 files as reviewed").click();
	await expect(dialog(page).getByRole("alert")).toHaveText(
		"This group has changed since you opened it, so nothing was marked.",
	);
	await expect(button(page, "Mark 33 files as reviewed")).toHaveCount(0);
	expect(await markedIn(command)).toEqual([byHand]);
	await button(page, "Open the group as it is now").click();
	await expect(dialog(page)).toHaveCount(0);
	await button(page, "Review as a group: 32 files").click();
	await button(page, "Mark 32 files as reviewed").click();
	await expectProgress(page, 33);

	// A later comparison without it opens the list.
	await button(page, "Undo 32 marks").click();
	await button(page, "Review as a group: 32 files").click();
	command.host.move("rev_1", pushed);
	await button(page, "Mark 32 files as reviewed").click();
	await button(page, "Open the group as it is now").click();
	await expect(navigator(page)).toContainText("No change repeats across files in this review.");
	expect(await markedIn(command)).toEqual([]);
});

test("group: C8 a group marks no near-match, and its request names the group only", async ({
	page,
}) => {
	const command = await onLocal(page);
	await open(page, index);
	await button(page, "Review as a group: 33 files").click();
	await button(page, "Mark 33 files as reviewed").click();
	await expectProgress(page, 34);
	expect((await markedIn(command)).sort()).toEqual(
		[byHand, ...index.matches.map(({ fileId }) => fileId)].sort(),
	);
	expect(actionsIn(command)).toEqual([
		{ kind: "mark-group", patternId: index.id, manifestDigest: index.manifestDigest },
	]);
	for (const { fileId } of index.exceptions) {
		await group(page, index).locator(`[data-file="${fileId}"]`).click();
		await expect(button(page, "Reviewed")).toHaveAttribute("aria-pressed", "false");
	}
});

test("group: C13 a shared group is pending until the service has it, and its undo too", async ({
	page,
}) => {
	const service = await onHosted(page);
	await open(page, guides);
	let letThrough = service.hold();
	await button(page, "Review as a group: 130 files").click();
	await button(page, "Mark 130 files as reviewed").click();
	await expectProgress(page, 131);
	await expect(status(page)).toHaveText("Sending 130 marks to Mergemap.");
	const standing = group(page, guides).locator(".sync-status");
	await expect(standing).toContainText("Pending");
	await expect(standing).not.toContainText("Synced");
	expect(await markedIn(service)).toEqual([byHand]);
	letThrough();
	await expect(standing).toContainText("Synced");
	await expect(status(page)).toHaveText("130 files marked as reviewed.");
	expect(await markedIn(service)).toHaveLength(131);

	letThrough = service.hold();
	await button(page, "Undo 130 marks").click();
	await expectProgress(page, 1);
	await expect(status(page)).toHaveText("Taking 130 marks off on Mergemap.");
	await expect(standing).toContainText("Pending");
	expect(await markedIn(service)).toHaveLength(131);
	letThrough();
	await expect(status(page)).toHaveText("The marks of 130 files were removed.");
	await expect(standing).toHaveCount(0);
	expect(await markedIn(service)).toEqual([byHand]);
	await page.reload();
	await expectProgress(page, 1);
});

test("group: C14 a review with no group says how the search for them ended", async ({
	browser,
}) => {
	const { patternSearch: _, ...unsaid } = manifest;
	const complete = "No change repeats across files in this review.";
	for (const [outcome, sentence] of [
		["complete", complete],
		["too-large", "This change is too large to look for repeated edits."],
		["out-of-time", "Looking for repeated edits took too long, so none are listed."],
		["failed", "Repeated edits couldn't be looked for."],
		[undefined, "This review doesn't say whether repeated edits were looked for."],
	] as const) {
		const review = {
			...(await recorded([])),
			manifest: outcome === undefined ? unsaid : { ...manifest, patternSearch: outcome },
		};
		for (const on of [onLocal, (page: Page) => onHosted(page, { review })]) {
			const page = await browser.newPage();
			await on(page, review);
			await open(page);
			await expect(navigator(page).locator(".navigator-empty")).toHaveText(sentence);
			await expect(page.getByText(complete)).toHaveCount(Number(outcome === "complete"));
			await page.close();
		}
	}
});

test("group: C15 two long edits that start the same can be told apart on a phone", async ({
	page,
}) => {
	await page.setViewportSize(phone);
	const shared = "export const limits = ".concat("retries, ".repeat(21));
	const edits = [1, 2].map((at): Pattern => ({
		...(at === 1 ? guides : index),
		transformation: {
			kind: "replace-text",
			from: `${shared}first${at};`,
			to: `${shared}second${at};`,
		},
	}));
	expect(shared.length).toBeGreaterThan(200);
	await onLocal(page, await recorded(edits));
	await open(page);
	const names = navigator(page).locator(".nav-group-name");
	await expect(names).toHaveCount(2);
	const [one, two] = await names.allTextContents();
	expect(one).not.toBe(two);
	expect(one).toContain("first1");
	expect(two).toContain("first2");
	for (const name of await names.all()) {
		const cut = await name.evaluate((element) => {
			const { overflowX, textOverflow, whiteSpace } = getComputedStyle(element);
			const { left, right } = element.getBoundingClientRect();
			const range = document.createRange();
			range.selectNodeContents(element);
			const text = range.getBoundingClientRect();
			return {
				isCut: text.right > right + 1 || text.left < left - 1 || right > window.innerWidth,
				overflowX,
				textOverflow,
				whiteSpace,
			};
		});
		expect(cut).toMatchObject({ isCut: false, overflowX: "visible", textOverflow: "clip" });
	}
	const [edit] = edits;
	if (edit?.transformation?.kind !== "replace-text") {
		throw new Error("The first edit isn't a replacement.");
	}
	await rowOf(page, edit).click();
	const whole = `Replace “${edit.transformation.from}” with “${edit.transformation.to}”`;
	await expect(group(page, edit).locator(".nav-group-edit")).toHaveText(whole);
	await button(page, "Read this change").click();
	await expect(groupView(page).locator(".group-edit")).toHaveText(whole);
});

test("group: C16 a review that lacks files marks no group, one that wasn't checked says so, and both undo", async ({
	page,
}) => {
	const about: Partial<ReviewContent> = {
		providerCheck: { kind: "unchecked", reason: "unavailable" },
	};
	const service = await onHosted(page, { about });
	const undo = async () => {
		await button(page, "Undo 130 marks").click();
		await expect(status(page)).toHaveText("The marks of 130 files were removed.");
		expect(await markedIn(service)).toEqual([byHand]);
	};
	const confirm = async () => {
		await button(page, "Review as a group: 130 files").click();
		await expect(dialog(page)).toContainText(
			"This review's files weren't compared with GitHub's list, so the group may lack some.",
		);
		await button(page, "Mark 130 files as reviewed").click();
		await expect(status(page)).toHaveText("130 files marked as reviewed.");
	};
	await open(page, guides);
	await confirm();
	await undo();
	await confirm();

	about.providerCheck = { kind: "incomplete", files: 341, added: 1, removed: 1, missing: 1 };
	await page.reload();
	await expectProgress(page, 131);
	await undo();
	await expect(group(page, guides)).toContainText(
		"This group can't be marked at once, since this review lacks files that GitHub lists.",
	);
	await expect(button(page, /^Review as a group/)).toHaveCount(0);
});

test("group: C18 opening what's in a group marks nothing", async ({ page }) => {
	const command = await onLocal(page);
	await open(page, index);
	const back = async () => {
		await page.goBack();
		await expect(groupView(page)).toBeVisible();
	};
	await button(groupView(page), "Open its full diff").click();
	await expect.poll(() => parameter(page, "file")).toBe("file_page_001");
	await back();
	await groupView(page)
		.getByRole("button", { name: /line \d+$/i })
		.first()
		.click();
	await expect.poll(() => parameter(page, "line")).not.toBeNull();
	await back();
	await group(page, index).locator("summary").click();
	for (const fileId of ["file_page_005", "file_page_012"]) {
		await group(page, index).locator(`[data-file="${fileId}"]`).click();
		await expect.poll(() => parameter(page, "file")).toBe(fileId);
		await expect(code(page).locator("table")).toBeVisible();
	}
	await expectProgress(page, 1);
	expect(actionsIn(command)).toEqual([]);
	expect(await markedIn(command)).toEqual([byHand]);
});

/** What axe finds, once nothing fades in any more. */
async function expectAccessible(page: Page): Promise<void> {
	await page.waitForFunction(() => document.getAnimations().length === 0);
	const { violations } = await new AxeBuilder({ page }).analyze();
	expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)])).toEqual([]);
	const { scroll, inner } = await page.evaluate(() => ({
		scroll: document.documentElement.scrollWidth,
		inner: window.innerWidth,
	}));
	expect(scroll).toBeLessThanOrEqual(inner);
}
for (const [size, viewport] of sizes) {
	test(`group: C19 a group is opened, read, confirmed and undone by keyboard, on a ${size}`, async ({
		page,
	}) => {
		await page.setViewportSize(viewport);
		await onLocal(page);
		await open(page);
		const press = async (target: Locator) => {
			await tabTo(page, target);
			await page.keyboard.press("Enter");
		};
		await expectAccessible(page);
		await press(rowOf(page, index));
		await expect(rowOf(page, index)).toHaveAttribute("aria-expanded", "true");
		await expect(rowOf(page, index)).toBeFocused();
		await expectAccessible(page);

		if (size === "phone") {
			await press(button(page, "Read this change"));
			await expect(page.locator(".reader")).toBeFocused();
			await expect(groupView(page)).toBeInViewport();
			await expectAccessible(page);
		}
		await tabTo(page, button(groupView(page), "Open its full diff"));
		if (size === "phone") {
			await press(button(page, "Show the navigator"));
		}
		// The list is before the group on the page, so the way back to it is Shift and Tab.
		const review = button(page, "Review as a group: 33 files");
		await goBackTo(page, review);
		await page.keyboard.press("Enter");
		await expect(dialog(page)).toBeVisible();
		await expectAccessible(page);
		await press(button(page, "Mark 33 files as reviewed"));
		await expectProgress(page, 34);
		await expect(button(page, "Undo 33 marks")).toBeFocused();
		await expectAccessible(page);
		await page.keyboard.press("Enter");
		await expectProgress(page, 1);
		await expect(review).toBeFocused();
		await expectAccessible(page);

		if (size === "phone") {
			await press(button(page, "Read this change"));
		}
		await press(button(groupView(page), "Open its full diff"));
		await expect.poll(() => parameter(page, "file")).toBe("file_page_001");
	});
}
