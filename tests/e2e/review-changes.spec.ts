import { readdirSync, readFileSync } from "node:fs";

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import type { BehaviorChange, Pattern, SnapshotManifest } from "../../packages/contracts/src/index";
import { tabKey, tabTo } from "./keyboard";

const changes = "/reviews/pr-482/review-changes";
const patterns = "/reviews/scale%2Fpatterns/review-changes";

const fixture = (path: string) => new URL(`../../fixtures/${path}`, import.meta.url);
const read = (path: string) => JSON.parse(readFileSync(fixture(path), "utf8"));
const manifestOf = (name: string): SnapshotManifest => read(`${name}/snapshot-manifest.json`);
const behaviorOf = (name: string): Array<BehaviorChange> =>
	readdirSync(fixture(`${name}/behavior-change`)).map((file) =>
		read(`${name}/behavior-change/${file}`),
	);
const flowkit = manifestOf("pr-482");

const navigator = (page: Page) => page.getByRole("navigation", { name: "Review navigator" });
const map = (page: Page) => page.getByRole("region", { name: "Impact map" });
const behavior = (page: Page) => page.getByRole("region", { name: "Behavior diff" });
const code = (page: Page) => page.getByRole("region", { name: "Code diff" });
const scopes = (page: Page) => page.getByRole("navigation", { name: "Behavior scope" });
const bar = (page: Page) => page.locator(".review-bar");
const button = (page: Page, name: string | RegExp) =>
	page.getByRole("button", { name, exact: true });
const search = (page: Page) => page.getByRole("searchbox", { name: "Search files and behavior" });
const editor = (page: Page) => page.getByRole("textbox", { name: /^Comment on/ });
const line = (page: Page, name: string) => code(page).locator(`tr[data-line~="${name}"]`);
const parameter = (page: Page, name: string) => new URL(page.url()).searchParams.get(name);

async function open(page: Page, address: string): Promise<void> {
	await page.goto(address);
	await expect(page.locator(".review-columns")).toBeVisible();
	await expect(page.getByText("Loading the diff…")).toHaveCount(0);
}
async function expectProgress(page: Page, count: number, total: number): Promise<void> {
	await expect(page.locator(".review-progress")).toHaveText(`${count} of ${total} reviewed`);
}
/** Changes the recorded reviews on their way to the page. */
const changeReviews = (page: Page, change: (script: string) => string) =>
	page.route("**/_nuxt/**/*.js", async (route) => {
		const response = await route.fetch();
		await route.fulfill({ response, body: change(await response.text()) });
	});
// A script the page still asks for as a test ends has no page to go to.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

const boxOf = async (part: Locator) => {
	const box = await part.boundingBox();
	if (box === null) {
		throw new Error("The part has no box.");
	}
	return box;
};
/** One row of Tree, by the name it starts with. */
const rowOf = (page: Page, name: string) =>
	navigator(page).getByRole("treeitem", { name: new RegExp(`^${name}`) });
/** The files the navigator lists, each by its ID. */
const listed = (page: Page) =>
	navigator(page)
		.locator("[data-file]")
		.evaluateAll((rows) => rows.map((row) => row.getAttribute("data-file") ?? ""));
/** Whether the first row right after another is this one. */
const below = (page: Page, name: string) =>
	line(page, name).locator("xpath=following-sibling::tr[1]");
/** What axe finds, once nothing fades in any more. */
const violations = async (page: Page) => {
	await page.waitForFunction(() => document.getAnimations().length === 0);
	return (await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [
		id,
		nodes.map(({ html }) => html),
	]);
};

test("C3: a file with no text stays in the navigator and the count, and says why", async ({
	page,
}) => {
	await open(page, `${patterns}?file=file_guide_010&view=tree`);
	await expect(code(page)).toContainText("The text of this file isn't available.");
	await expect(code(page).locator("table")).toHaveCount(0);
	await expect(navigator(page).locator('[data-file="file_guide_010"]')).toHaveCount(1);
	await expectProgress(page, 1, 340);
});

test("C5: both diffs share one scroll, and only their own headers stick in it", async ({
	page,
}) => {
	await open(page, `${changes}?file=file_executor`);
	const reader = page.locator(".reader");
	const headers = [behavior(page), code(page)].map((part) => part.locator("header"));
	const [behaviorHead, codeHead] = headers;
	if (behaviorHead === undefined || codeHead === undefined) {
		throw new Error("A diff has no header.");
	}
	const fixed = [page.locator("header.top"), map(page), bar(page)];
	const before = await Promise.all(fixed.map(boxOf));
	const top = (await boxOf(reader)).y;
	const scrollTo = (to: "start" | "code" | "end") =>
		reader.evaluate((element, where) => {
			const section = element.querySelectorAll<HTMLElement>("section")[1];
			element.scrollTop = { start: 0, code: (section?.offsetTop ?? 0) + 120, end: 1e6 }[where];
			return element.scrollTop;
		}, to);

	await scrollTo("start");
	expect((await boxOf(behaviorHead)).y).toBeCloseTo(top, 0);
	expect((await boxOf(codeHead)).y).toBeGreaterThan(top + 40);
	const positions = [0];
	for (const to of ["code", "end"] as const) {
		positions.push(await scrollTo(to));
		expect((await boxOf(codeHead)).y).toBeCloseTo(top, 0);
		// The first header left with its section.
		const { y, height } = await boxOf(behaviorHead);
		expect(y + height).toBeLessThanOrEqual(top + 1);
	}
	expect(new Set(positions).size).toBe(3);
	expect(await Promise.all(fixed.map(boxOf))).toEqual(before);
	expect(await page.evaluate(() => window.scrollY)).toBe(0);
	// Nothing in the reader scrolls on its own, down or sideways.
	expect(
		await reader.evaluate(
			(element) =>
				[...element.querySelectorAll("section, table, .behavior")].filter((part) =>
					/auto|scroll/.test(getComputedStyle(part).overflow),
				).length,
		),
	).toBe(0);
});

for (const name of ["pr-482", "scale/anchors"]) {
	test(`C6: every behavior change of ${name} shows both its texts exactly`, async ({ page }) => {
		const { files, subsystems } = manifestOf(name);
		const recorded = behaviorOf(name);
		expect(recorded.length).toBeGreaterThan(0);
		for (const { id, entity, baseText, proposedText } of recorded) {
			const owned = new Set(
				subsystems
					.filter((subsystem) => [subsystem.id, subsystem.systemId].includes(entity.id))
					.map((subsystem) => subsystem.id),
			);
			const file = files.find(
				({ fileId, ownerIds }) =>
					fileId === entity.id || ownerIds.some((owner) => owned.has(owner)),
			);
			const query = new URLSearchParams({ file: file?.fileId ?? "", scope: entity.kind });
			await open(page, `/reviews/${encodeURIComponent(name)}/review-changes?${query}`);
			const section = behavior(page).locator(`[data-behavior="${id}"]`);
			const texts = await section.evaluate((element) =>
				["del", "ins"].map((tag) => element.querySelector(tag)?.textContent ?? null),
			);
			expect(texts, id).toEqual([baseText, proposedText]);
			await expect(section.getByText("Undocumented")).toHaveCount(baseText === null ? 1 : 0);
		}
	});
}

test("C6: a wholly new document is marked, and a new section of an old one isn't", async ({
	page,
}) => {
	await open(page, `${changes}?file=file_retry_policy`);
	await expect(behavior(page).getByText("New", { exact: true })).toBeVisible();
	await expect(behavior(page).getByText("Undocumented")).toBeVisible();
	await open(page, "/reviews/scale%2Fanchors/review-changes?file=file_route_planner");
	await expect(behavior(page).getByText("Undocumented")).toBeVisible();
	await expect(behavior(page).getByText("New", { exact: true })).toHaveCount(0);
	await expect(behavior(page).locator("[data-behavior]")).toHaveCount(3);
	await open(page, `${changes}?file=file_pending&scope=subsystem`);
	await expect(behavior(page)).toContainText("No description change");
});

test("C7: a scope's text stays from file to file, and changing it leaves the open diff", async ({
	page,
}) => {
	await open(page, `${changes}?file=file_executor`);
	await code(page)
		.locator("table")
		.evaluate((table) => table.setAttribute("data-kept", ""));
	await scopes(page).getByRole("button", { name: "Core Engine" }).click();
	const text = behavior(page).locator(".behavior");
	await expect(text).toContainText("A step that fails ends its workflow.");
	const system = await text.textContent();
	await scopes(page).getByRole("button", { name: "Execution" }).click();
	await expect(text).toContainText("A step runs once.");
	const subsystem = await text.textContent();
	await expect(code(page).locator("table[data-kept]")).toHaveCount(1);
	expect(parameter(page, "file")).toBe("file_executor");

	for (const [scope, expected] of [
		["Execution", subsystem],
		["Core Engine", system],
	] as const) {
		await scopes(page).getByRole("button", { name: scope }).click();
		for (const file of ["file_scheduler", "file_job", "file_executor"]) {
			await navigator(page).locator(`[data-file=${file}]`).click();
			await expect.poll(() => parameter(page, "file")).toBe(file);
			expect(await text.textContent()).toBe(expected);
			await expect(scopes(page).locator("[aria-current]")).toHaveText(scope);
		}
	}
});

for (const { id, file, name } of [
	{ id: "ev_cancel_check", file: "executor.ts", name: "new-89" },
	{ id: "ev_race", file: "database.ts", name: "new-58" },
	{ id: "ev_boundary", file: "RetrySettings.vue", name: "new-2" },
]) {
	test(`C8: ${id} opens its file at the cited line, with the finding right below it`, async ({
		page,
	}) => {
		await open(page, `${changes}?anchor=${id}`);
		await expect(code(page).locator(".diff-path")).toContainText(file);
		await expect(line(page, name)).toHaveAttribute("aria-current", "true");
		await expect(line(page, name)).toBeInViewport();
		await expect(below(page, name).locator(`[data-evidence="${id}"]`)).toBeInViewport();
	});
}

test("C8: a statement leads to evidence in another file, and takes the focus there", async ({
	page,
}) => {
	await open(page, `${changes}?file=file_scheduler`);
	await button(page, "Evidence at database.ts, line 58").click();
	await expect(code(page).locator(".diff-path")).toHaveText("src/storage/database.ts");
	await expect(line(page, "new-58")).toBeInViewport();
	await expect(line(page, "new-58")).toBeFocused();
	await expect(below(page, "new-58").locator("[data-evidence=ev_race]")).toBeVisible();
	expect(parameter(page, "file")).toBe("file_database");
	expect(parameter(page, "anchor")).toBe("ev_race");
});

for (const { place, spoil, message } of [
	{
		place: "on another revision",
		spoil: (body: string) =>
			body.replaceAll("82a08f1a229e55ce6880daa86081e6a968dc5522", (blob, at: number) =>
				/"anchors"[^\]]*$/.test(body.slice(Math.max(0, at - 200), at)) ? "9".repeat(40) : blob,
			),
		message: "This is on another revision of the file.",
	},
	{
		place: "outside the change",
		spoil: (body: string) => body.replaceAll(/("(?:start|end)Line": )89\b/g, "$145"),
		message: "This line isn't part of this change.",
	},
]) {
	test(`C8: evidence ${place} shows above the lines, and says so`, async ({ page }) => {
		await changeReviews(page, (script) => (script.includes("snap_482") ? spoil(script) : script));
		await open(page, `${changes}?anchor=ev_cancel_check`);
		const note = code(page).locator(".diff-notes [data-evidence=ev_cancel_check]");
		await expect(note).toContainText(message);
		await expect(note).toBeInViewport();
		// The finding says it, so nothing else does.
		await expect(code(page).getByText(message)).toHaveCount(1);
		await expect(code(page).locator("table [data-evidence]")).toHaveCount(0);
		await expect(line(page, "new-89")).not.toHaveAttribute("aria-current");
	});
}

/** Gives a record of pr-482 another anchor in the same file, made from its first one. */
const citeAgain = (page: Page, id: string, change: (anchor: string) => string) =>
	changeReviews(page, (script) => {
		const anchors = new RegExp(
			`("id": "${id}"[\\s\\S]*?"anchors": \\[\\s*)(\\{[^{}]*\\{[^{}]*\\}[^{}]*\\})`,
		);
		return script.replace(anchors, (_, before, first) => `${before}${first},${change(first)}`);
	});
const atLines = (start: number, end: number) => (anchor: string) =>
	anchor.replace(/(?<="startLine": )\d+/, `${start}`).replace(/(?<="endLine": )\d+/, `${end}`);

test("C8: evidence with two places in one file leads to each, and keeps it after a reload", async ({
	page,
}) => {
	await citeAgain(page, "ev_cancel_check", atLines(82, 84));
	await open(page, `${changes}?anchor=ev_cancel_check`);
	const cited = code(page).locator("tr[data-cited]");
	await expect(cited).toHaveCount(1);
	await below(page, "new-89")
		.getByRole("button", { name: "Also at executor.ts, lines 82 to 84" })
		.click();
	// Every line of the place is marked, and the finding is below the last one.
	await expect(cited).toHaveCount(3);
	await expect(line(page, "new-82")).toBeFocused();
	await expect(line(page, "new-84")).toHaveAttribute("aria-current", "true");
	await expect(below(page, "new-84").locator("[data-evidence=ev_cancel_check]")).toBeVisible();
	await page.reload();
	await expect(line(page, "new-82")).toHaveAttribute("aria-current", "true");
	await expect(line(page, "new-89")).not.toHaveAttribute("aria-current");
	await below(page, "new-84").getByRole("button", { name: "Also at executor.ts, line 89" }).click();
	await expect(line(page, "new-89")).toBeFocused();
	await expect(line(page, "new-82")).not.toHaveAttribute("aria-current");
});

test("C8: a statement with two places in one file leads to each", async ({ page }) => {
	await citeAgain(page, "bc_executor_failure", atLines(89, 89));
	await open(page, `${changes}?file=file_executor`);
	for (const number of [89, 78]) {
		await behavior(page)
			.getByRole("button", { name: `executor.ts, line ${number}`, exact: true })
			.click();
		await expect(line(page, `new-${number}`)).toBeFocused();
		await expect(code(page).locator("tr[data-cited]")).toHaveCount(1);
	}
});

test("C8: a second place on another revision leads to its reason, and marks no line", async ({
	page,
}) => {
	await citeAgain(page, "ev_cancel_check", (anchor) =>
		atLines(82, 82)(anchor).replace(/(?<="blob": ")[0-9a-f]+/, "9".repeat(40)),
	);
	await open(page, `${changes}?anchor=ev_cancel_check`);
	await below(page, "new-89").getByRole("button", { name: "Also at executor.ts, line 82" }).click();
	await expect(code(page)).toBeFocused();
	await expect(code(page).locator(".diff-notes")).toBeInViewport();
	await expect(code(page).locator(".diff-notes")).toContainText("another revision of the file");
	await expect(code(page).locator("tr[data-cited]")).toHaveCount(0);
});

test("a finding on a range of lines marks them all", async ({ page }) => {
	await changeReviews(page, (script) => script.replaceAll(/(?<="startLine": )89\b/g, "82"));
	await open(page, `${changes}?anchor=ev_cancel_check`);
	await expect(code(page).locator("tr[data-cited]")).toHaveCount(8);
	await expect(line(page, "new-82")).toHaveAttribute("aria-current", "true");
	await expect(line(page, "new-89")).toHaveAttribute("aria-current", "true");
	await expect(line(page, "new-90")).not.toHaveAttribute("aria-current");
});

test("a line the address names is shown, and one that isn't there says so", async ({ page }) => {
	await open(page, `${changes}?file=file_executor&line=new-82`);
	await expect(line(page, "new-82")).toHaveAttribute("aria-current", "true");
	await expect(line(page, "new-82")).toBeInViewport();
	await open(page, `${changes}?file=file_executor&line=new-9999`);
	await expect(code(page).getByRole("status")).toHaveText("This review has no line “new-9999”.");
	await open(page, `${changes}?file=file_executor&line=new-45`);
	await expect(code(page).getByRole("status")).toHaveText("This line isn't part of this change.");
	await expect(code(page).locator("tr[data-cited]")).toHaveCount(0);
});

/** Writes a comment with the button that has this name, and leaves the editor open. */
async function write(page: Page, opener: string, body: string): Promise<void> {
	await button(page, opener).click();
	await expect(editor(page)).toBeFocused();
	await editor(page).fill(body);
}

test("C9: a comment goes below a new line, a removed line and at the top for the file", async ({
	page,
}) => {
	await open(page, `${changes}?file=file_executor`);
	const removed = await code(page).locator("tr.is-removed").first().getAttribute("data-line");
	const number = removed?.replace("old-", "");
	for (const [opener, body] of [
		["Comment on line 89", "On the new line."],
		[`Comment on removed line ${number}`, "On the removed line."],
		["Comment on this file", "On the file."],
	] as const) {
		await write(page, opener, body);
		await button(page, "Add comment").click();
		await expect(editor(page)).toHaveCount(0);
		await expect(button(page, opener)).toBeFocused();
	}
	// Below the line, the finding comes first and the comment after it.
	await expect(below(page, "new-89").locator("[data-evidence]")).toBeVisible();
	await expect(
		line(page, "new-89").locator("xpath=following-sibling::tr[2]").locator("[data-comment]"),
	).toContainText("On the new line.");
	await expect(below(page, removed ?? "").locator("[data-comment]")).toContainText(
		"On the removed line.",
	);
	await expect(code(page).locator(".diff-notes [data-comment]")).toContainText("On the file.");
	await expect(code(page).locator("[data-comment]")).toHaveCount(3);
});

test("C9: each side keeps its own draft, and Escape closes the editor and keeps the text", async ({
	page,
}) => {
	await open(page, `${changes}?file=file_workflows`);
	// One number that's on both sides, and stands for two lines.
	const number = await code(page).evaluate((section) => {
		const names = (kind: string) =>
			[...section.querySelectorAll(`tr.is-${kind}`)].map(
				(row) => row.getAttribute("data-line") ?? "",
			);
		const added = new Set(names("added").map((name) => name.replace("new-", "")));
		return names("removed")
			.map((name) => name.replace("old-", ""))
			.find((old) => added.has(old));
	});
	expect(number).toBeDefined();
	const places = [`removed line ${number}`, `line ${number}`];
	for (const place of places) {
		await write(page, `Comment on ${place}`, `About ${place}.`);
		await expect(page.getByText("Saved in this browser", { exact: true })).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(editor(page)).toHaveCount(0);
		await expect(button(page, `Continue your draft on ${place}`)).toBeFocused();
	}
	for (const place of places) {
		await button(page, `Continue your draft on ${place}`).click();
		await expect(editor(page)).toHaveValue(`About ${place}.`);
	}
	await button(page, "Add comment").click();
	await expect(button(page, `Comment on ${places[1]}`)).toBeFocused();
	await expect(button(page, `Continue your draft on ${places[0]}`)).toBeAttached();
	// An empty comment isn't added, and says what's missing.
	await button(page, "Comment on this file").click();
	await button(page, "Add comment").click();
	await expect(editor(page)).toHaveAttribute("aria-invalid", "true");
	await expect(editor(page)).toBeFocused();
	await expect(page.getByText("Saved in this browser", { exact: true })).toHaveCount(0);
	await editor(page).fill("Now there's one.");
	await expect(editor(page)).not.toHaveAttribute("aria-invalid", "true");
	await expect(code(page).locator("[data-comment]")).toHaveCount(1);
	// The button that opened the editor closes it too.
	await button(page, "Continue your draft on this file").click();
	await expect(editor(page)).toHaveCount(0);
});

test("C9: Escape cancels a word that's being composed, and leaves the editor open", async ({
	page,
}) => {
	await open(page, `${changes}?file=file_executor`);
	await write(page, "Comment on line 82", "再試行");
	const escape = { key: "Escape", bubbles: true, cancelable: true };
	await editor(page).dispatchEvent("keydown", { ...escape, isComposing: true });
	await expect(editor(page)).toBeFocused();
	await expect(editor(page)).toHaveValue("再試行");
	await editor(page).dispatchEvent("keydown", escape);
	await expect(editor(page)).toHaveCount(0);
});

test("a removed comment can be put back where it was", async ({ page }) => {
	await open(page, `${changes}?file=file_executor`);
	await write(page, "Comment on line 82", "Why wait here?");
	// The whole editor comes into view, and not the text box alone.
	await expect(button(page, "Add comment")).toBeInViewport({ ratio: 1 });
	await button(page, "Add comment").click();
	await button(page, "Remove").click();
	await expect(code(page)).toContainText("Comment removed.");
	await expect(button(page, "Undo")).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(below(page, "new-82")).toContainText("Why wait here?");
	await expect(button(page, "Remove")).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(button(page, "Undo")).toBeFocused();
	await page.reload();
	await expect(line(page, "new-82")).toBeAttached();
	await expect(code(page).locator("[data-comment]")).toHaveCount(0);
});

test("comments on one line stay in the order they were written", async ({ page }) => {
	await open(page, `${changes}?file=file_executor`);
	for (const body of ["First.", "Second."]) {
		await write(page, "Comment on line 82", body);
		await button(page, "Add comment").click();
		await expect(code(page).locator("[data-comment]", { hasText: body })).toBeVisible();
	}
	const comments = code(page).locator("[data-comment]");
	await expect(comments).toContainText(["First.", "Second."]);
	await comments.first().getByRole("button", { name: "Remove" }).click();
	await expect(comments).toContainText(["Comment removed.", "Second."]);
});

test("another file starts at its top, with its row in view", async ({ page }) => {
	await open(page, `${patterns}?view=tree&file=file_page_030`);
	await expect(navigator(page).locator("[data-file=file_page_030]")).toBeInViewport();
	const top = () => page.locator(".reader").evaluate((reader) => reader.scrollTop);
	await open(page, `${changes}?file=file_executor`);
	// A long description, which would keep the place on its own.
	await page.addStyleTag({ content: ".behavior { min-block-size: 200rem; }" });
	await page.locator(".reader").evaluate((reader) => reader.scrollTo(0, 200));
	expect(await top()).toBe(200);
	await navigator(page).locator("[data-file=file_scheduler]").click();
	await expect(code(page).locator(".diff-path")).toContainText("scheduler.ts");
	await expect.poll(top).toBe(0);
});

test("a place takes the focus only when the reviewer followed a link to it", async ({ page }) => {
	await open(page, `${changes}?anchor=ev_cancel_check`);
	await expect(line(page, "new-89")).toBeInViewport();
	await expect(line(page, "new-89")).not.toBeFocused();
	await behavior(page).getByRole("button", { name: "executor.ts, line 78", exact: true }).click();
	await expect(line(page, "new-78")).toBeFocused();
	await page.goBack();
	await expect(line(page, "new-89")).toHaveAttribute("aria-current", "true");
	await expect(line(page, "new-89")).toBeInViewport();
	await expect(line(page, "new-89")).not.toBeFocused();
});

test("a line that's found late doesn't take the place of a later one", async ({ page }) => {
	await open(page, `${changes}?file=file_executor`);
	await expect(page).toHaveURL(/comparison=/);
	// The one address of each place, so that opening it is a single navigation.
	const goTo = (name: string) =>
		page.evaluate(
			(address) => window.useNuxtApp().$router.push(address),
			`${changes}?comparison=cmp_482&file=file_executor&line=${name}`,
		);
	// The first line's anchor waits until the test lets it go.
	await page.evaluate(() => {
		const { digest } = crypto.subtle;
		const held = new Promise((resolve) => {
			addEventListener("release", resolve, { once: true });
		});
		crypto.subtle.digest = async (...given) => {
			crypto.subtle.digest = digest;
			await held;
			return digest.apply(crypto.subtle, given);
		};
	});
	await goTo("new-82");
	await goTo("new-89");
	await expect(line(page, "new-89")).toHaveAttribute("aria-current", "true");
	await page.evaluate(async () => {
		dispatchEvent(new Event("release"));
		await new Promise((resolve) => {
			setTimeout(resolve, 100);
		});
	});
	await expect(line(page, "new-89")).toHaveAttribute("aria-current", "true");
	await expect(line(page, "new-82")).not.toHaveAttribute("aria-current");
});

test("a file the review doesn't change says so, and has no diff to ask for", async ({ page }) => {
	const errors: Array<string> = [];
	page.on("console", (message) => {
		if (message.type() === "error") {
			errors.push(message.text());
		}
	});
	const file = JSON.stringify({
		fileId: "file_same",
		path: "src/same.ts",
		blob: "a".repeat(40),
		ownerIds: ["sub_execution"],
	});
	await changeReviews(page, (script) =>
		script.replaceAll(/("unchangedFiles": \[)\s*\]/g, `$1${file}]`),
	);
	await open(page, `${changes}?file=file_same`);
	await expect(code(page)).toContainText("This file isn't changed here.");
	await expect(button(page, "Reviewed")).toHaveCount(0);
	await expect(button(page, "Mark & next")).toBeDisabled();
	expect(errors).toEqual([]);
});

test("another review starts with no filter on", async ({ page }) => {
	await open(page, `${changes}?view=tree`);
	await search(page).fill("history");
	await expect.poll(() => listed(page)).toHaveLength(1);
	await page.evaluate(
		(address) => window.useNuxtApp().$router.push(address),
		"/reviews/scale%2Fanchors/review-changes?view=tree",
	);
	await expect(search(page)).toHaveValue("");
	await expect.poll(() => listed(page)).toHaveLength(17);
});

test("the arrow keys go from line to line, and Tab leaves the lines at once", async ({ page }) => {
	await open(page, `${changes}?file=file_executor`);
	const lines = code(page).locator(".code-comment");
	await expect(code(page).locator('.code-comment[tabindex="0"]')).toHaveCount(1);
	await lines.first().focus();
	await page.keyboard.press("Alt+ArrowDown");
	await expect(lines.first()).toBeFocused();
	await page.keyboard.press("ArrowDown");
	await expect(lines.nth(1)).toBeFocused();
	await page.keyboard.press("End");
	await expect(lines.last()).toBeFocused();
	await expect(lines.last()).toBeInViewport();
	await page.keyboard.press("ArrowUp");
	await expect(lines.nth(-2)).toBeFocused();
	await page.keyboard.press("Home");
	await expect(lines.first()).toBeFocused();
	await page.keyboard.press("Tab");
	await expect(button(page, "Finish review")).toBeFocused();
});

test("C10: Plan, Patterns and Tree keep the open file, and Plan says why each step is there", async ({
	page,
}) => {
	await open(page, `${patterns}?file=file_output_001`);
	const current = navigator(page).locator("[data-file][aria-current]");
	const step = navigator(page).getByRole("button", { name: /^expected\.txt|case-001/ });
	await expect(step.first()).toContainText("An entry point the change touches.");
	for (const view of ["Patterns", "Tree", "Plan"]) {
		await navigator(page).getByRole("button", { name: view, exact: true }).click();
		await expect(navigator(page).getByRole("button", { name: view, exact: true })).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		if (view === "Patterns") {
			// The files of a group are listed once it's open, and it takes the open file's place.
			expect(parameter(page, "file")).toBe("file_output_001");
			await navigator(page)
				.getByRole("button", { name: /^Add “ *guide:/ })
				.click();
			await expect(page.locator(".group-reader")).toBeVisible();
			expect(parameter(page, "file")).toBeNull();
			await page.goBack();
			expect(parameter(page, "file")).toBe("file_output_001");
			continue;
		}
		await expect(current).toHaveCount(1);
		await expect(current).toHaveAttribute("data-file", "file_output_001");
		await expect(current).toBeVisible();
		expect(parameter(page, "file")).toBe("file_output_001");
	}
	await open(page, changes);
	const path = read("pr-482/review-path/path_retry.json");
	await expect(navigator(page).locator(".nav-section li")).toHaveCount(path.stops.length);
	for (const [index, { reason }] of path.stops.entries()) {
		await expect(navigator(page).locator(".nav-section li").nth(index)).toContainText(reason);
	}
});

for (const { width, height } of [
	{ width: 1440, height: 900 },
	{ width: 1280, height: 720 },
	{ width: 1920, height: 1080 },
	{ width: 390, height: 844 },
]) {
	test(`every system keeps its label on the lower map, at ${width} by ${height}`, async ({
		page,
	}) => {
		// Fonts differ from machine to machine, so the labels have room for a wider one too.
		await page.addInitScript(() => {
			addEventListener("DOMContentLoaded", () => {
				const wider = document.createElement("style");
				wider.textContent = ".impact-map-label { letter-spacing: 0.08em; }";
				document.head.append(wider);
			});
		});
		await page.setViewportSize({ width, height });
		await open(page, changes);
		await expect(map(page).locator(".impact-map-label.is-placed")).toHaveCount(6);
	});
}

for (const [name, address, count] of [
	["pr-482", changes, 18],
	["scale/patterns", patterns, 340],
] as const) {
	test(`C11: Tree has all ${count} files of ${name}, each once and under its owners`, async ({
		page,
	}) => {
		await open(page, `${address}?view=tree`);
		const { files, systems, subsystems } = manifestOf(name);
		const rows = await navigator(page)
			.getByRole("treeitem")
			.evaluateAll((items) =>
				items.map((item) => ({
					level: Number(item.getAttribute("aria-level")),
					name: item.querySelector(".file-text")?.textContent?.trim() ?? "",
					file: item.getAttribute("data-file"),
				})),
			);
		const under: Array<string> = [];
		const found = rows.flatMap((row) => {
			under[row.level] = row.name;
			return row.file === null ? [] : [`${under[1]} / ${under[2]} / ${row.file}`];
		});
		const expected = files.map(({ fileId, ownerIds }) => {
			const owner = subsystems.find(({ id }) => id === ownerIds[0]);
			const system = systems.find(({ id }) => id === owner?.systemId);
			return `${system?.name} / ${owner?.name} / ${fileId}`;
		});
		expect(found).toHaveLength(count);
		expect(found.sort()).toEqual(expected.sort());
	});
}

test("C11: a file with no owner and one with two are listed, each under its label", async ({
	page,
}) => {
	await changeReviews(page, (script) =>
		script
			.replaceAll('"ownerIds": ["sub_webhooks"]', '"ownerIds": []')
			.replaceAll('"ownerIds": ["sub_workspace"]', '"ownerIds": ["sub_storage", "sub_queries"]'),
	);
	await open(page, `${changes}?view=tree`);
	const names = await navigator(page).getByRole("treeitem").allTextContents();
	const at = (text: string) => names.findIndex((name) => name.trim().startsWith(text));
	expect(at("history.ts")).toBe(at("Several owners") + 1);
	expect(at("notify.ts")).toBe(at("No owner") + 1);
	expect(new Set(await listed(page)).size).toBe(18);
	// It's no scope of a behavior, so choosing it opens and closes it.
	await rowOf(page, "No owner").click();
	await expect(rowOf(page, "notify.ts")).toHaveCount(0);
	await rowOf(page, "No owner").click();
	await expect(rowOf(page, "notify.ts")).toBeVisible();
	expect(parameter(page, "file")).toBeNull();
});

test("the tree opens, closes and moves by keyboard, as one stop for Tab", async ({ page }) => {
	await open(page, `${changes}?view=tree&file=file_executor`);
	const row = (name: string) => rowOf(page, name);
	await navigator(page).getByRole("button", { name: "Tests" }).focus();
	await page.keyboard.press("Tab");
	await expect(row("executor.ts")).toBeFocused();
	await page.keyboard.press("ArrowLeft");
	await expect(row("Execution")).toBeFocused();
	await page.keyboard.press("ArrowLeft");
	await expect(row("Execution")).toHaveAttribute("aria-expanded", "false");
	await expect(row("executor.ts")).toHaveCount(0);
	await page.keyboard.press("ArrowDown");
	await expect(row("Data Layer")).toBeFocused();
	await page.keyboard.press("ArrowUp");
	await page.keyboard.press("ArrowRight");
	await page.keyboard.press("ArrowRight");
	await expect(row("executor.ts")).toBeFocused();
	await page.keyboard.press("ArrowDown");
	await page.keyboard.press("Enter");
	await expect.poll(() => parameter(page, "file")).toBe("file_scheduler");
	await expect(row("scheduler.ts")).toBeFocused();
	await page.keyboard.press("Tab");
	await expect(row("scheduler.ts")).not.toBeFocused();
	await expect(navigator(page).locator(":focus")).toHaveCount(0);
	// A file opened elsewhere opens the groups around it again.
	await row("Data Layer").locator(".tree-toggle").click();
	await expect(row("database.ts")).toHaveCount(0);
	await button(page, "Evidence at database.ts, line 58").click();
	await expect(row("database.ts")).toBeVisible();
});

test("C12: a search keeps each match's parents, and the filters that are on", async ({ page }) => {
	await open(page, `${changes}?view=tree&file=file_executor_test`);
	const names = () =>
		navigator(page)
			.getByRole("treeitem")
			.locator(".file-text")
			.evaluateAll((rows) =>
				rows.map((row) => (row.querySelector(".file-name") ?? row).textContent?.trim()),
			);
	const core = ["Core Engine", "Execution"];
	// A closed group still shows what matches in it.
	await rowOf(page, "Core Engine").locator(".tree-toggle").click();
	await expect.poll(names).not.toContain("backoff.ts");
	await search(page).fill("src/execution/BACK");
	await expect.poll(names).toEqual([...core, "backoff.ts"]);
	await search(page).fill("history");
	await expect.poll(names).toEqual(["Frontend", "Workspace", "history.ts"]);
	// A text of one file's behavior, and then one of its whole subsystem.
	await search(page).fill("never again after a permanent error");
	await expect.poll(names).toEqual([...core, "retryPolicy.ts"]);
	await search(page).fill("a step runs once");
	await expect.poll(async () => (await names()).length).toBe(8);

	await navigator(page).getByRole("button", { name: "Tests" }).click();
	await expect.poll(names).toEqual([...core, "executor.test.ts"]);
	await navigator(page).getByRole("button", { name: "Unreviewed" }).click();
	await expect.poll(names).toEqual([...core, "executor.test.ts"]);
	await button(page, "Reviewed").click();
	await expect(navigator(page)).toContainText("No file matches here.");
	await search(page).fill("executor");
	for (const name of ["Tests", "Unreviewed"]) {
		await expect(navigator(page).getByRole("button", { name })).toHaveAttribute(
			"aria-pressed",
			"true",
		);
	}
	await expect(navigator(page)).toContainText("No file matches here.");
	await button(page, "Clear the search and filters").click();
	await expect.poll(async () => (await listed(page)).length).toBe(18);
	await expect(search(page)).toHaveValue("");
});

test("C13: only Mark & next and Reviewed change the marks, and Reviewed takes one off", async ({
	page,
}) => {
	await open(page, `${changes}?file=file_workflows`);
	await expectProgress(page, 0, 18);
	// Reading, following a step, another view, evidence and the map add none.
	await page.locator(".reader").evaluate((reader) => reader.scrollTo(0, reader.scrollHeight));
	await navigator(page).locator("[data-file=file_scheduler]").click();
	await button(page, "Evidence at database.ts, line 58").click();
	await navigator(page).getByRole("button", { name: "Tree" }).click();
	await navigator(page).locator("[data-file=file_executor]").click();
	await map(page).getByRole("button", { name: "scheduler.ts" }).click();
	await expect.poll(() => parameter(page, "file")).toBe("file_scheduler");
	await expectProgress(page, 0, 18);

	await navigator(page).getByRole("button", { name: "Plan" }).click();
	await navigator(page).locator("[data-file=file_workflows]").click();
	const { stops } = read("pr-482/review-path/path_retry.json");
	for (const index of [0, 1]) {
		await expect.poll(() => parameter(page, "file")).toBe(stops[index].fileId);
		await button(page, "Mark & next").click();
		await expect.poll(() => parameter(page, "file")).toBe(stops[index + 1].fileId);
		await expectProgress(page, index + 1, 18);
		await expect(button(page, "Mark & next")).toBeFocused();
	}

	const toggle = button(page, "Reviewed");
	await expect(toggle).toHaveAttribute("aria-pressed", "false");
	await toggle.click();
	await expect(toggle).toHaveAttribute("aria-pressed", "true");
	await expectProgress(page, 3, 18);
	expect(parameter(page, "file")).toBe(stops[2].fileId);
	await toggle.click();
	await expect(toggle).toHaveAttribute("aria-pressed", "false");
	await expectProgress(page, 2, 18);

	// The last file goes around to the first with no mark, and marking a file twice counts once.
	await navigator(page)
		.locator(`[data-file=${stops.at(-1).fileId}]`)
		.click();
	await button(page, "Mark & next").click();
	await expect.poll(() => parameter(page, "file")).toBe(stops[2].fileId);
	await navigator(page).locator("[data-file=file_workflows]").click();
	await button(page, "Mark & next").click();
	await expect.poll(() => parameter(page, "file")).toBe(stops[2].fileId);
	await expectProgress(page, 3, 18);
});

test("C13: the last file is marked too, and then the decision leads", async ({ page }) => {
	await open(page, changes);
	await expect(button(page, "Mark & next")).toBeDisabled();
	await button(page, "Open the first unreviewed file").click();
	await expect.poll(() => parameter(page, "path")).toBe("path_retry");
	const leading = "rgb(11, 122, 104)";
	await expect(button(page, "Mark & next")).toHaveCSS("background-color", leading);
	for (let count = 1; count <= 18; count += 1) {
		await button(page, "Mark & next").click();
		await expectProgress(page, count, 18);
	}
	const status = bar(page).getByRole("status");
	await expect(status).toContainText("No unreviewed file is left.");
	expect(new Set(await listed(page)).size).toBe(18);
	// The two buttons swap which one leads.
	await expect(button(page, "Finish review")).toHaveCSS("background-color", leading);
	await expect(button(page, "Mark & next")).not.toHaveCSS("background-color", leading);
	// What the last mark did is said until another file opens.
	await navigator(page).locator("[data-file=file_workflows]").click();
	await expect(status).toBeEmpty();
	await open(page, changes);
	await expect(page.getByText("No file is open.")).toBeVisible();
	await expect(button(page, "Open the first unreviewed file")).toHaveCount(0);
});

const patternOf = (ruleId: string): Pattern => read(`scale/patterns/pattern/${ruleId}.json`);
/** The files that each gain a link to a guide. */
const guideLinks = patternOf("insert-lines");
/** The files whose links to the index each change, and two that change more than that. */
const indexLinks = patternOf("replace-text");
const group = (page: Page, { id }: Pattern) => navigator(page).locator(`[data-pattern="${id}"]`);
const dialog = (page: Page) => page.getByRole("dialog");
/** What the preview says, by its label. */
const preview = (page: Page) =>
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

test("C14: the preview says exactly what's marked, whatever a filter shows", async ({ page }) => {
	await open(page, `${patterns}?view=patterns&pattern=${guideLinks.id}`);
	await search(page).fill("case-001");
	await expect(group(page, guideLinks).locator("[data-file]")).toHaveCount(1);
	await button(page, "Review as a group: 130 files").click();
	await expect(dialog(page)).toContainText(
		"breaks this rule”. Each of these files changes only by the rule insert-lines, version 1.",
	);
	expect(await preview(page)).toEqual({
		"In the group": "131 files",
		"Already reviewed": "1 file",
		"New marks": "130",
		"Not in the group": "0 files",
	});
	await expect(dialog(page)).toContainText("The search and filters don't change what's marked.");
	const { matches } = guideLinks;
	await expect(dialog(page).locator("details li")).toHaveCount(matches.length);
	await expectProgress(page, 1, 340);
	await button(page, "Cancel").click();
	await expectProgress(page, 1, 340);

	await search(page).fill("");
	await group(page, indexLinks).getByRole("button").first().click();
	await button(page, "Review as a group: 33 files").click();
	expect(await preview(page)).toMatchObject({
		"In the group": "33 files",
		"Not in the group": "2 files",
	});
	const { exceptions } = indexLinks;
	expect(exceptions).toHaveLength(2);
	for (const [index, { reason }] of exceptions.entries()) {
		await expect(dialog(page).locator(".group-exceptions li").nth(index)).toContainText(reason);
	}
	await button(page, "Mark 33 files as reviewed").click();
	await expectProgress(page, 34, 340);
	for (const { fileId } of exceptions) {
		await group(page, indexLinks).locator(`[data-file=${fileId}]`).click();
		await expect(button(page, "Reviewed")).toHaveAttribute("aria-pressed", "false");
	}
});

test("C15: undo leaves the mark made by hand, also after a reload", async ({ page }) => {
	await open(page, `${patterns}?view=patterns&pattern=${guideLinks.id}`);
	await expect(button(page, /^Undo/)).toHaveCount(0);
	await button(page, "Review as a group: 130 files").click();
	await button(page, "Mark 130 files as reviewed").click();
	await expect(dialog(page)).toHaveCount(0);
	await expectProgress(page, 131, 340);
	await expect(group(page, guideLinks)).toContainText("Every file of this group is reviewed.");
	await page.reload();
	await expectProgress(page, 131, 340);

	// One mark taken off by hand is no longer the batch's to undo.
	await group(page, guideLinks).locator("summary").click();
	await group(page, guideLinks).locator("[data-file=file_output_001]").click();
	await button(page, "Reviewed").click();
	await expectProgress(page, 130, 340);
	await button(page, "Undo 129 marks").click();
	await expectProgress(page, 1, 340);
	await expect(button(page, /^Undo/)).toHaveCount(0);
	await group(page, guideLinks).locator("[data-file=file_output_042]").click();
	await expect(button(page, "Reviewed")).toHaveAttribute("aria-pressed", "true");
});

/** What a test changes in a running store. */
const inStore = (page: Page, store: string, change: string) =>
	page.evaluate(
		([name, code]) => {
			const { _s: stores } = window.useNuxtApp().vueApp.config.globalProperties.$pinia;
			new Function("store", code ?? "")(stores.get(name ?? ""));
		},
		[store, change],
	);

test("C15: a group that changed while it was shown marks nothing, and is shown again", async ({
	page,
}) => {
	await open(page, `${patterns}?view=patterns&pattern=${indexLinks.id}`);
	await button(page, "Review as a group: 33 files").click();
	await inStore(
		page,
		"review",
		"const { patterns } = store.state.review; patterns.push({ ...patterns.pop(), manifestDigest: '0'.repeat(64) }); store.state.review.patterns = [...patterns];",
	);
	await button(page, "Mark 33 files as reviewed").click();
	await expect(dialog(page).getByRole("alert")).toContainText("nothing was marked");
	await expect(button(page, "Mark 33 files as reviewed")).toHaveCount(0);
	await button(page, "Open the group as it is now").click();
	await expect(dialog(page)).toHaveCount(0);
	// A group the review no longer has can't be shown again.
	await button(page, "Review as a group: 33 files").click();
	await inStore(page, "review", "store.state.review.patterns.splice(0);");
	await button(page, "Mark 33 files as reviewed").click();
	await button(page, "Open the group as it is now").click();
	await expect(dialog(page)).toHaveCount(0);
	await expectProgress(page, 1, 340);
});

test("C15: a group with a file whose change isn't all here has no button that marks it", async ({
	page,
}) => {
	await changeReviews(page, (script) =>
		script.replace(
			/("fileId": "file_output_002"[\s\S]{0,700}?"coverage": )"complete"/,
			'$1"partial"',
		),
	);
	await open(page, `${patterns}?view=patterns&pattern=${guideLinks.id}`);
	await expect(group(page, guideLinks)).toContainText("This group can't be marked at once");
	await expect(button(page, /^Review as a group/)).toHaveCount(0);
});

test("C16: a decision needs its text and a confirmation, shows its revision and can change", async ({
	page,
}) => {
	const revision = flowkit.comparison.head.slice(0, 7);
	await open(page, `${changes}?file=file_executor`);
	await button(page, "Reviewed").click();
	await button(page, "Finish review").click();
	await expect(dialog(page)).toContainText(/3 open findings,\s+17 unreviewed files/);
	await expect(dialog(page)).toContainText("Nothing is sent to GitHub.");
	await expect(dialog(page).getByRole("radio")).toHaveCount(3);
	const text = dialog(page).getByRole("textbox");
	for (const name of ["Comment", "Request changes"]) {
		await dialog(page).getByRole("radio", { name }).check();
		await button(page, "Save decision").click();
		await expect(text).toHaveAttribute("aria-invalid", "true");
		await expect(text).toBeFocused();
	}
	await text.fill("Book the run only when it wasn't cancelled.");
	await expect(text).not.toHaveAttribute("aria-invalid", "true");
	await page.keyboard.press("Escape");
	await expect(dialog(page)).toHaveCount(0);
	await expect(button(page, "Finish review")).toBeFocused();
	await expect(page.locator(".review-decision")).toHaveCount(0);

	await page.keyboard.press("Enter");
	await expect(text).toHaveValue("Book the run only when it wasn't cancelled.");
	await button(page, "Save decision").click();
	await expect(page.locator(".review-decision")).toHaveText(`Changes requested at ${revision}`);
	await button(page, "Update decision").click();
	await expect(dialog(page).getByRole("radio", { name: "Request changes" })).toBeChecked();
	await dialog(page).getByRole("radio", { name: "Approve" }).check();
	await text.fill("");
	await dialog(page).getByRole("button", { name: "Update decision" }).click();
	await expect(page.locator(".review-decision")).toHaveText(`Approved at ${revision}`);
});

test("C17: the work stays through files, views, tabs and a reload, and never enters the address", async ({
	page,
}) => {
	await open(page, `${changes}?file=file_executor`);
	const secrets = ["comment-secret", "draft-secret", "decision-secret"];
	const addresses = new Set<string>();
	page.on("framenavigated", () => addresses.add(page.url()));
	await write(page, "Comment on line 82", "comment-secret");
	await button(page, "Add comment").click();
	await write(page, "Comment on line 83", "draft-secret");
	await button(page, "Reviewed").click();
	await button(page, "Finish review").click();
	await dialog(page).getByRole("textbox").fill("decision-secret");
	await button(page, "Save decision").click();

	const isAllHere = async () => {
		await expect(below(page, "new-82")).toContainText("comment-secret");
		await expect(button(page, "Continue your draft on line 83")).toBeAttached();
		await expect(button(page, "Reviewed")).toHaveAttribute("aria-pressed", "true");
		await expect(page.locator(".review-decision")).toContainText("Commented at");
		addresses.add(page.url());
	};
	await isAllHere();
	await navigator(page).locator("[data-file=file_job]").click();
	await expect(code(page).locator("[data-comment]")).toHaveCount(0);
	await navigator(page).getByRole("button", { name: "Tree" }).click();
	await navigator(page).locator("[data-file=file_executor]").click();
	await isAllHere();
	await page.getByRole("link", { name: "Findings" }).click();
	await page.getByRole("link", { name: "Review changes" }).click();
	await isAllHere();
	await page.reload();
	await isAllHere();
	await button(page, "Continue your draft on line 83").click();
	await expect(editor(page)).toHaveValue("draft-secret");
	await button(page, "Update decision").click();
	await expect(dialog(page).getByRole("textbox")).toHaveValue("decision-secret");
	expect(addresses.size).toBeGreaterThan(2);
	for (const address of addresses) {
		for (const secret of secrets) {
			expect(address).not.toContain(secret);
		}
	}
});

test("C19: a row of Tree and its point on the map lead to each other at every scope", async ({
	page,
}) => {
	await open(page, `${changes}?view=tree&file=file_executor`);
	const row = (name: string) => rowOf(page, name);
	const point = (name: string) => map(page).getByRole("button", { name });
	for (const { rowName, pointName, scope } of [
		{ rowName: "Data Layer", pointName: "Data Layer, 3 files", scope: "system" },
		{ rowName: "Storage", pointName: "Storage, 2 files", scope: "subsystem" },
		{ rowName: "database.ts", pointName: "database.ts", scope: null },
	]) {
		await row(rowName).click();
		await expect.poll(() => parameter(page, "scope")).toBe(scope);
		expect(parameter(page, "file")).toBe("file_database");
		await expect(point(pointName)).toHaveAttribute("aria-current", "true");

		// Away, and back from the map.
		const away = { system: "Core Engine", subsystem: "Execution" }[scope ?? ""] ?? "migration.sql";
		await row(away).click();
		await expect(row(rowName)).not.toHaveAttribute("aria-current");
		await expect(point(pointName)).toBeAttached();
		await point(pointName).focus();
		await page.keyboard.press("Enter");
		await expect(row(rowName)).toHaveAttribute("aria-current", "true");
		await expect.poll(() => parameter(page, "scope")).toBe(scope);
	}
});

test("a diff that doesn't load says so, and Try again loads it", async ({ page }) => {
	await open(page, `${changes}?file=file_executor`);
	await inStore(page, "patch", "store.state = { status: 'failed' };");
	await expect(code(page).getByRole("alert")).toContainText("This diff couldn't be loaded.");
	await expect(code(page).locator("table")).toHaveCount(0);
	await navigator(page).locator("[data-file=file_job]").click();
	await expect(code(page).locator("table")).toBeVisible();
	await inStore(page, "patch", "store.state = { status: 'failed' };");
	await button(page, "Try again").click();
	await expect(code(page).locator("table")).toBeVisible();
	await expect(code(page).locator(".diff-path")).toHaveText("src/execution/job.ts");
});

test("a browser that can't save says so for as long as it's true, on every tab", async ({
	page,
}) => {
	const warning = "This browser can't save your work. It's kept until you close this page.";
	await page.addInitScript(() => {
		Storage.prototype.setItem = () => {
			throw new Error("Full.");
		};
	});
	await open(page, `${changes}?file=file_executor`);
	await expect(page.getByText(warning)).toHaveCount(0);
	await write(page, "Comment on line 82", "Kept in memory.");
	await expect(page.getByRole("alert")).toHaveText(warning);
	await expect(page.getByText("Saved in this browser", { exact: true })).toHaveCount(0);
	await button(page, "Add comment").click();
	await page.getByRole("link", { name: "Findings" }).click();
	await expect(page.getByRole("alert")).toHaveText(warning);
	await page.getByRole("link", { name: "Review changes" }).click();
	await expect(below(page, "new-82")).toContainText("Kept in memory.");
	await button(page, "Finish review").click();
	await expect(dialog(page)).not.toContainText("saved in this browser");
	await expect(dialog(page)).toContainText("Nothing is sent to GitHub.");
});

test.describe("on a phone", () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test("the navigator and the reader take turns, and nothing is wider than the page", async ({
		page,
	}) => {
		await open(page, changes);
		await expect(navigator(page)).toBeVisible();
		await navigator(page).locator("[data-file=file_executor]").tap();
		await expect(navigator(page)).toBeHidden();
		await expect(code(page)).toBeVisible();
		await expect(page.locator(".reader")).toBeFocused();
		await button(page, "Show the navigator").tap();
		await expect(navigator(page)).toBeVisible();
		await expect(code(page)).toBeHidden();
		await button(page, "Hide the navigator").tap();
		await button(page, "Mark & next").tap();
		await expect(bar(page).getByRole("status")).toContainText("executor.ts is reviewed.");
		await expect(code(page)).toBeVisible();
		// The header is one row, so the lines keep their room.
		expect((await boxOf(code(page).locator("header"))).height).toBeLessThan(60);
		expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
		expect(
			await page.locator(".reader").evaluate((reader) => reader.scrollWidth - reader.clientWidth),
		).toBe(0);
		expect(await violations(page)).toEqual([]);
	});
	test("a long path gives way in its header, and the button keeps its word whole", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 320, height: 844 });
		await open(page, `${patterns}?file=file_page_012`);
		const lines = await button(page, "Reviewed").evaluate((element) => {
			const word = document
				.evaluate(".//text()[normalize-space()='Reviewed']", element)
				.iterateNext();
			const range = document.createRange();
			range.selectNodeContents(word ?? element);
			return range.getClientRects().length;
		});
		expect(lines).toBe(1);
		expect((await boxOf(code(page).locator("header"))).height).toBeLessThan(60);
	});
});

test("a low window scrolls as a whole, so every part is still reachable", async ({ page }) => {
	await page.setViewportSize({ width: 640, height: 360 });
	await open(page, `${changes}?file=file_executor`);
	await button(page, "Mark & next").scrollIntoViewIfNeeded();
	await expect(button(page, "Mark & next")).toBeInViewport();
	expect((await boxOf(page.locator(".reader"))).height).toBeGreaterThan(100);
});

test("C22: a whole review by pointer", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: "the sample review" }).click();
	await page.getByRole("link", { name: "Review changes" }).click();
	await navigator(page)
		.getByRole("button", { name: /^executor\.ts/ })
		.click();
	await behavior(page).getByRole("button", { name: "executor.ts, line 78" }).click();
	await expect(line(page, "new-78")).toBeInViewport();
	await write(page, "Comment on line 78", "Does this hold for a cancelled step?");
	expect(await violations(page)).toEqual([]);
	await button(page, "Add comment").click();
	await expect(below(page, "new-78")).toContainText("Does this hold for a cancelled step?");
	await button(page, "Mark & next").click();
	await expectProgress(page, 1, 18);
	await button(page, "Finish review").click();
	await dialog(page).getByRole("radio", { name: "Request changes" }).check();
	await dialog(page).getByRole("textbox").fill("See my comment.");
	expect(await violations(page)).toEqual([]);
	await button(page, "Save decision").click();
	await expect(page.locator(".review-decision")).toContainText("Changes requested at");
	expect(await violations(page)).toEqual([]);
});

for (const [size, viewport] of [
	["desktop", { width: 1440, height: 900 }],
	["phone", { width: 390, height: 844 }],
] as const) {
	test(`C22: a whole review by keyboard from Tree, with no canvas, on a ${size}`, async ({
		page,
	}) => {
		await page.setViewportSize(viewport);
		await page.addInitScript(() => {
			HTMLCanvasElement.prototype.getContext = () => null;
		});
		await open(page, changes);
		await tabTo(page, map(page).getByRole("button", { name: "Tree" }));
		await page.keyboard.press("Enter");
		await tabTo(page, rowOf(page, "Core Engine"));
		await page.keyboard.press("Enter");
		await expect.poll(() => parameter(page, "scope")).toBe("system");
		await expect(scopes(page).locator("[aria-current]")).toHaveText("Core Engine");
		if (size === "phone") {
			// The system's first file took the navigator's place.
			await expect(page.locator(".reader")).toBeFocused();
			await tabTo(page, button(page, "Show the navigator"));
			await page.keyboard.press("Enter");
			await page.keyboard.press(`Shift+${tabKey(page)}`);
		}
		await expect(navigator(page).locator("[role=treeitem]:focus")).toHaveCount(1);
		await page.keyboard.press("Home");
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("ArrowDown");
		await expect(rowOf(page, "executor.ts")).toBeFocused();
		await page.keyboard.press("Enter");
		await expect.poll(() => parameter(page, "file")).toBe("file_executor");
		const statement = behavior(page).getByRole("button", { name: "executor.ts, line 78" });
		await tabTo(page, statement);
		await page.keyboard.press("Enter");
		await expect(line(page, "new-78")).toBeFocused();
		await page.keyboard.press(tabKey(page));
		await expect(button(page, "Comment on line 78")).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(editor(page)).toBeFocused();
		await page.keyboard.type("Does this hold for a cancelled step?");
		expect(await violations(page)).toEqual([]);
		await tabTo(page, button(page, "Add comment"));
		await page.keyboard.press("Enter");
		await expect(below(page, "new-78")).toContainText("Does this hold for a cancelled step?");
		await tabTo(page, button(page, "Mark & next"));
		await page.keyboard.press("Enter");
		await expectProgress(page, 1, 18);
		// On a phone the focus went on to the next file.
		await (size === "phone"
			? tabTo(page, button(page, "Finish review"))
			: page.keyboard.press(`Shift+${tabKey(page)}`));
		await expect(button(page, "Finish review")).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(dialog(page).getByRole("radio", { name: "Comment" })).toBeFocused();
		// Safari doesn't go from the first choice to the last.
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("ArrowDown");
		await expect(dialog(page).getByRole("radio", { name: "Request changes" })).toBeChecked();
		await page.keyboard.press(tabKey(page));
		await page.keyboard.type("See my comment.");
		expect(await violations(page)).toEqual([]);
		await tabTo(page, button(page, "Save decision"));
		await page.keyboard.press("Enter");
		await expect(page.locator(".review-decision")).toContainText("Changes requested at");
		expect(await violations(page)).toEqual([]);
	});
}
