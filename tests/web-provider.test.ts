import { expect, test } from "vitest";

import type { Tab } from "../apps/web/app/review/address";
import { browserLock } from "../apps/web/app/review/browser-store";
import { fixtureReviews } from "../apps/web/app/review/fixture-provider";
import { NotFoundError, NoTextError } from "../apps/web/app/review/provider";
import { resolveSelection } from "../apps/web/app/review/selection";
import { memoryStorage } from "../apps/web/app/review/test-support";
import { fixtureNames, openFixture } from "../packages/replay/src/index";
import {
	checkAnchor,
	isActive,
	locate,
	resolveAnchor,
	splitLines,
} from "../packages/review/src/index";

// The review app's provider over the recorded reviews. It is here, and not beside its code, since
// Turborepo would miss a changed fixture there.

const providerOn = (storage = memoryStorage()) =>
	fixtureReviews(() => storage, browserLock(undefined));

test("the scope is the recorded mark's reviewer and review, or this browser's own", async () => {
	const provider = providerOn();
	expect((await provider.open("scale/patterns")).scope).toEqual({
		reviewId: "rev_1",
		reviewerId: "user_1",
		comparisonId: "cmp_patterns",
	});
	expect((await provider.open("pr-482")).scope).toEqual({
		reviewId: "pr-482",
		reviewerId: "local",
		comparisonId: "cmp_482",
	});
});

test("the mark made by hand in scale/patterns counts, and stays off once it's taken off", async () => {
	const storage = memoryStorage();
	const provider = providerOn(storage);
	const review = await provider.open("scale/patterns");
	const active = async (from: typeof provider) =>
		(await from.work.read(review)).marks.filter(isActive).map(({ fileId }) => fileId);
	expect(await active(provider)).toEqual(["file_output_042"]);

	await provider.work.unmark(review, "file_output_042");

	const later = providerOn(storage);
	await later.open("scale/patterns");
	expect(await active(later)).toEqual([]);
	const other = await provider.open("pr-482");
	expect((await provider.work.read(other)).marks).toEqual([]);
});

test("a recorded mark counts only for its own review, reviewer and comparison", async () => {
	const provider = providerOn();
	const review = await provider.open("scale/patterns");
	for (const field of ["reviewId", "reviewerId", "comparisonId"] as const) {
		const other = { ...review, scope: { ...review.scope, [field]: "other" } };
		expect((await provider.work.read(other)).marks, field).toEqual([]);
	}
});

test.each(fixtureNames)("every changed file of %s gives its patch", async (name) => {
	const provider = providerOn();
	const review = await provider.open(name);
	for (const file of review.manifest.files) {
		expect(await provider.patch(review, file.fileId)).toMatchObject({
			comparisonId: review.manifest.comparison.id,
			fileId: file.fileId,
			patchDigest: file.patchDigest,
			content: { kind: file.changedLines === undefined ? "unavailable" : "hunks" },
		});
	}
});

test("an anchor on a line is valid, current on its blob and found in the file's patch", async () => {
	const provider = providerOn();
	const fixture = await openFixture("pr-482");
	const review = await provider.open("pr-482");
	const [file] = review.manifest.files;
	if (file === undefined) {
		throw new Error("The fixture has no file.");
	}
	const patch = await provider.patch(review, file.fileId);
	for (const [side, number, blob] of [
		["new", 89, file.newBlob],
		["old", 60, file.oldBlob],
	] as const) {
		const anchor = await provider.anchor(review, file.fileId, { side, number });
		expect(anchor).toMatchObject({ comparisonId: "cmp_482", fileId: file.fileId, blob });
		expect(checkAnchor(anchor).ok).toBe(true);
		const text = (await fixture.text(blob ?? "")) ?? "";
		expect(await resolveAnchor(anchor, { id: anchor.blob, lines: splitLines(text) })).toEqual(
			anchor,
		);
		expect(locate(patch, file, anchor)).toEqual({
			at: "lines",
			side,
			startLine: number,
			endLine: number,
		});
	}
	// The recorded finding is on the same line, so the two anchors are the same.
	const finding = review.evidence.find(({ id }) => id === "ev_cancel_check");
	expect(await provider.anchor(review, file.fileId, { side: "new", number: 89 })).toEqual(
		finding?.anchors[0],
	);
});

test("an anchor on a whole file needs no text, and may be on a file the review leaves as it is", async () => {
	const provider = providerOn();
	const review = await provider.open("scale/anchors");
	const { files, unchangedFiles } = review.manifest;
	const noText = files.find(({ fileId }) => fileId === "file_geometry");
	const [unchanged] = unchangedFiles;

	expect(await provider.anchor(review, "file_geometry")).toEqual({
		comparisonId: "cmp_anchors",
		fileId: "file_geometry",
		blob: noText?.newBlob,
		state: "current",
		target: { kind: "file" },
	});
	expect(await provider.anchor(review, unchanged?.fileId ?? "")).toMatchObject({
		blob: unchanged?.blob,
	});
});

test("a file, a line or a side the review doesn't have is not found", async () => {
	const provider = providerOn();
	const review = await provider.open("pr-482");
	const at = (fileId: string, side: "old" | "new", number: number) =>
		provider.anchor(review, fileId, { side, number });

	for (const [asked, message] of [
		[provider.patch(review, "file_x"), "This review has no changed file “file_x”."],
		[provider.anchor(review, "file_x"), "This review has no file “file_x”."],
		[at("file_executor", "new", 93), "This review has no line “new-93”."],
		[at("file_backoff", "old", 1), "The file “file_backoff” has no text on that side."],
	] as const) {
		await expect(asked).rejects.toBeInstanceOf(NotFoundError);
		await expect(asked).rejects.toThrow(message);
	}
	expect((await at("file_executor", "new", 92)).target).toMatchObject({ startLine: 92 });
});

test("the lines of a file are read, and one past its end or with no text says so", async () => {
	const provider = providerOn();
	const review = await provider.open("pr-482");
	const at = (startLine: number, endLine: number) =>
		provider.lines(review, "file_executor", { side: "new", startLine, endLine });
	expect(await at(92, 95)).toMatchObject({ firstLine: 92, lines: [expect.any(String)] });
	await expect(at(93, 95)).rejects.toThrow(new NotFoundError("This review has no line “new-93”."));
	const partial = await provider.open("scale/anchors");
	await expect(
		provider.lines(partial, "file_geometry", { side: "old", startLine: 1, endLine: 1 }),
	).rejects.toBeInstanceOf(NoTextError);
});

test("a commit opens with its own files and marks, and the whole review's findings", async () => {
	const provider = providerOn();
	const whole = await provider.open("pr-482");
	const commits = whole.commits ?? [];
	expect(commits.map(({ comparisonId }) => comparisonId)).toEqual(
		[1, 2, 3, 4, 5, 6, 7].map((place) => `cmp_482_${place}`),
	);
	expect(whole.full).toBe(whole.manifest);
	for (const { comparisonId, id } of commits) {
		const review = await provider.open("pr-482", comparisonId);
		expect(review.manifest.comparison).toMatchObject({ id: comparisonId, head: id });
		expect(review.scope).toEqual({ ...whole.scope, comparisonId });
		expect(review).toMatchObject({ patterns: [], paths: [] });
		for (const part of ["full", "evidence", "checks", "commits", "behaviorChanges"] as const) {
			expect(review[part], part).toEqual(whole[part]);
		}
		for (const file of review.manifest.files) {
			const patch = await provider.patch(review, file.fileId);
			expect(patch, file.fileId).toMatchObject({ comparisonId, content: { kind: "hunks" } });
			expect(await provider.anchor(review, file.fileId)).toMatchObject({ comparisonId });
		}
	}
	await expect(provider.open("pr-482", "cmp_482_8")).rejects.toThrow(
		"This review has no comparison “cmp_482_8”.",
	);
});

test("T16: evidence never opens at a commit, and is still named on the other tabs", async () => {
	const provider = providerOn();
	const review = await provider.open("pr-482", "cmp_482_6");
	const at = (tab: Tab, anchorId: string) =>
		resolveSelection(review, {
			reviewId: "pr-482",
			tab,
			selection: { scope: "file", view: "tree", anchorId },
		});
	for (const { id } of review.evidence) {
		const reader = at("review-changes", id);
		expect(reader.selected).toMatchObject({ anchor: undefined, file: undefined });
		expect(reader.problems).toEqual([
			{
				part: "anchor",
				message: `The anchor “${id}” is on the whole pull request, and not on this commit.`,
			},
		]);
		const findings = at("findings", id);
		expect(findings.problems).toEqual([]);
		expect(findings.selected.anchor).toMatchObject({ id });
		expect(findings.selected.anchor?.target).toBeUndefined();
		expect(findings.address.selection).toMatchObject({
			comparisonId: "cmp_482_6",
			anchorId: id,
			fileId: undefined,
		});
	}
});
