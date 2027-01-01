import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";
import type { Page, Route } from "@playwright/test";

import { madeUpCommand } from "../../apps/web/app/review/live-support";
import { madeUpReview } from "../../packages/api/src/made-up-review";
import type { MemoryReview } from "../../packages/api/src/memory-host";
import type { SnapshotManifest } from "../../packages/contracts/src/index";

const recorded: SnapshotManifest = JSON.parse(
	readFileSync(
		new URL("../../fixtures/scale/patterns/snapshot-manifest.json", import.meta.url),
		"utf8",
	),
);
/** How many files the reader loads ahead: `LOOK_AHEAD` in `apps/web/app/stores/patch.ts`. */
const AHEAD = 2;

/** The file whose diff a request asks for. */
const idOf = (url: string) => /files\/([^/]+)\/patch/.exec(url)?.[1];

/** Opens the 340-file review on a made-up command, which can hold back each diff. */
async function open(page: Page, { isHeld = false, change = (m: SnapshotManifest) => m } = {}) {
	const made = await madeUpReview();
	const { manifest: own } = made;
	const [patch] = made.patches;
	const manifest = change({ ...recorded, schemaVersion: own.schemaVersion, evidenceIds: [] });
	const patches = manifest.files.flatMap((file) =>
		file.patch === "complete" && patch
			? [
					{
						...patch,
						comparisonId: manifest.comparison.id,
						fileId: file.fileId,
						patchDigest: file.patchDigest,
					},
				]
			: [],
	);
	const review: MemoryReview = { ...made, manifest, patches, evidence: [] };
	const command = await madeUpCommand(review);
	const asked: Array<string> = [];
	const failed: Array<string> = [];
	const state = { isHeld };
	page.on("requestfailed", (request) => {
		const id = idOf(request.url());
		if (id !== undefined) {
			failed.push(id);
		}
	});
	await page.addInitScript(() => {
		const { fetch } = window;
		window.fetch = (input, init) => {
			if (String(input).includes("/patch")) {
				// What the page showed when it asked for its first diff, kept where the test can read it.
				document.documentElement.dataset.listed ??= JSON.stringify({
					rows: document.querySelectorAll(".navigator [data-file]").length,
					count: document.querySelector(".review-progress")?.textContent?.trim() ?? "",
				});
			}
			return fetch(input, init);
		};
	});
	await page.route("**/*", async (route: Route) => {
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
		const answer = async () => {
			const got = await command.fetchAs("user_1")(`${pathname}${search}`, {
				method: request.method(),
				headers: { "content-type": request.headers()["content-type"] ?? "" },
				body: request.postData() ?? undefined,
			});
			await route
				.fulfill({ status: got.status, contentType: "application/json", body: await got.text() })
				.catch(() => {});
		};
		const id = idOf(pathname);
		if (id !== undefined) {
			asked.push(id);
			if (state.isHeld) {
				return;
			}
		}
		return answer();
	});
	const first = manifest.files[0]!.fileId;
	await page.goto(`/reviews/rev_1/review-changes?view=tree&file=${first}`);
	await expect(page.locator(".review-progress")).toContainText(`of ${manifest.files.length}`);
	return { asked, failed, state, first, manifest };
}
const rows = (page: Page) =>
	page
		.locator(".navigator [data-file]")
		.evaluateAll((all) => all.map((row) => row.getAttribute("data-file")));
const code = (page: Page) => page.getByRole("region", { name: "Code diff" });

test("large: C1 with every diff held, the counts and 340 distinct files show", async ({ page }) => {
	await open(page, { isHeld: true });
	await expect(page.locator(".review-progress")).toContainText("0 of 340");
	expect(new Set(await rows(page)).size).toBe(340);
	await expect(code(page).locator("table")).toHaveCount(0);
});

test("large: C2 the counts and the list are on the page before a diff is asked for", async ({
	page,
}) => {
	await open(page);
	await expect(code(page).locator("table")).toBeVisible();
	expect(JSON.parse((await page.locator("html").getAttribute("data-listed")) ?? "")).toEqual({
		rows: 340,
		count: "0 of 340 reviewed",
	});
});

test("large: C3 the open file is asked for first, then at most two more", async ({ page }) => {
	const { asked, first } = await open(page);
	await expect(code(page).locator("table")).toBeVisible();
	await page.waitForTimeout(1000);
	expect(asked[0]).toBe(first);
	expect(asked).toHaveLength(1 + AHEAD);
});

test("large: C4 a file loaded ahead opens with no second request", async ({ page }) => {
	const { asked } = await open(page);
	await expect.poll(() => asked.length).toBe(1 + AHEAD);
	const next = asked[1]!;
	await page.getByRole("button", { name: "Mark & next" }).click();
	await expect(page).toHaveURL(new RegExp(`file=${next}`));
	await expect(code(page).locator("table")).toBeVisible();
	await page.waitForTimeout(500);
	expect(asked.filter((id) => id === next)).toHaveLength(1);
});

test("large: C5 a file that is left is aborted", async ({ page }) => {
	const { asked, failed, first, manifest } = await open(page, { isHeld: true });
	await expect.poll(() => asked).toContain(first);
	await page.locator(`.navigator [data-file="${manifest.files.at(-1)!.fileId}"]`).click();
	await expect.poll(() => failed, { timeout: 3000 }).toContain(first);
});

test("large: leaving the tab aborts the open file's diff", async ({ page }) => {
	const { asked, failed, first } = await open(page, { isHeld: true });
	await expect.poll(() => asked).toContain(first);
	await page.getByRole("link", { name: "Overview" }).click();
	await expect.poll(() => failed, { timeout: 3000 }).toContain(first);
});

test("large: going back to no open file aborts the diff", async ({ page }) => {
	const { failed, manifest, asked } = await open(page, { isHeld: true });
	const last = manifest.files.at(-1)!.fileId;
	await page.goto("/reviews/rev_1/review-changes?view=tree");
	await page.locator(`.navigator [data-file="${last}"]`).click();
	await expect.poll(() => asked).toContain(last);
	expect(failed).not.toContain(last);
	await page.goBack();
	await expect(page.getByText("No file is open.")).toBeVisible();
	await expect.poll(() => failed, { timeout: 3000 }).toContain(last);
});

test("large: C10 every kind of file stays in the list, and says its state", async ({ page }) => {
	const states = ["binary", "inaccessible", "truncated"] as const;
	const { failed, asked, state, manifest, first } = await open(page, {
		isHeld: true,
		change: (m) => ({
			...m,
			files: m.files.map((file, index) => {
				const patch = states[index - 1];
				if (patch !== undefined) {
					return { ...file, patch, coverage: "partial" as const, changedLines: undefined };
				}
				if (index === 4) {
					return {
						...file,
						status: "removed" as const,
						newPath: null,
						newBlob: null,
						newMode: null,
					};
				}
				if (index === 5) {
					return { ...file, status: "renamed" as const, oldPath: `old/${file.newPath}` };
				}
				return file;
			}),
		}),
	});
	await expect.poll(() => asked).toContain(first);
	expect(new Set(await rows(page)).size).toBe(340);
	state.isHeld = false;
	for (const [index, text] of [
		[1, "This is a binary file."],
		[2, "isn't available"],
		[3, "Part of this diff is missing"],
	] as const) {
		await page.locator(`.navigator [data-file="${manifest.files[index]!.fileId}"]`).click();
		await expect(code(page)).toContainText(text);
	}
	expect(new Set(await rows(page)).size).toBe(340);
	expect(failed).toContain(first);
});
