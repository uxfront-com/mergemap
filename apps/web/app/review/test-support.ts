import type { Anchor, SnapshotManifest } from "@mergemap/contracts";
import { filePatch } from "@mergemap/review";
import { ref } from "vue";

import { browserLock, browserStore } from "./browser-store";
import { browserWork } from "./browser-work";
import { openedIn } from "./opened";
import { NotFoundError, NoTextError } from "./provider";
import type { Review, ReviewProvider } from "./provider";

const digest = `sha256:${"0".repeat(64)}`;
const blob = "b".repeat(40);

export const anchorAt = (fileId: string, startLine?: number): Anchor => ({
	comparisonId: "cmp_1",
	fileId,
	blob,
	state: "current",
	target:
		startLine === undefined
			? { kind: "file" }
			: { kind: "lines", side: "new", startLine, endLine: startLine, contextDigest: digest },
});

const changed = (
	fileId: string,
	ownerIds: Array<string>,
	paths: { oldPath: string | null; newPath: string | null },
): SnapshotManifest["files"][number] => ({
	fileId,
	...paths,
	oldBlob: paths.oldPath === null ? null : blob,
	newBlob: paths.newPath === null ? null : blob,
	oldMode: paths.oldPath === null ? null : "100644",
	newMode: paths.newPath === null ? null : "100644",
	status: paths.newPath === null ? "removed" : "added",
	patch: "complete",
	patchDigest: digest,
	ownerIds,
	coverage: "complete",
});

/** A small made-up review, with a file for each kind of ownership. */
export function madeUpReview(id = "review", comparisonId = "cmp_1"): Review {
	const manifest: SnapshotManifest = {
		schemaVersion: "6.0.0",
		snapshotId: "snap_1",
		comparison: {
			id: comparisonId,
			repositoryId: "repo_1",
			targetTip: "1".repeat(40),
			base: "2".repeat(40),
			head: "3".repeat(40),
			method: "merge-base",
			permissions: { base: "full", head: "full" },
			engineVersion: "1",
			configurationVersion: "1",
			schemaVersion: "6.0.0",
		},
		analyzers: [],
		systems: [
			{ id: "sys_a", name: "System A" },
			{ id: "sys_b", name: "System B" },
		],
		subsystems: [
			{ id: "sub_1", name: "One", systemId: "sys_a" },
			{ id: "sub_2", name: "Two", systemId: "sys_a" },
			{ id: "sub_3", name: "Three", systemId: "sys_b" },
		],
		files: [
			changed("file_a", ["sub_1"], { oldPath: null, newPath: "a.ts" }),
			changed("file_shared", ["sub_3", "sub_2", "sub_1"], { oldPath: null, newPath: "s.ts" }),
			changed("file_free", [], { oldPath: "gone.ts", newPath: null }),
		],
		unchangedFiles: [{ fileId: "file_same", path: "same.ts", blob, ownerIds: ["sub_3"] }],
		edges: [],
		coverage: [],
		evidenceIds: ["ev_two", "both"],
	};
	return {
		id,
		scope: { reviewId: id, reviewerId: "user_1", comparisonId },
		manifest,
		full: manifest,
		checks: [],
		commits: null,
		opensCommits: true,
		evidence: [
			{
				id: "ev_two",
				kind: "check",
				revision: "3".repeat(40),
				source: "independent-check",
				recordedAt: "2026-01-05T10:00:00Z",
				summary: "In two files.",
				anchors: [anchorAt("file_a", 4), anchorAt("file_shared", 9)],
			},
			{
				id: "both",
				kind: "rule",
				revision: "3".repeat(40),
				source: "independent-check",
				recordedAt: "2026-01-05T10:00:00Z",
				summary: "The evidence.",
				anchors: [anchorAt("file_same")],
			},
		],
		behaviorChanges: ["both", "bc_removed"].map((changeId) => ({
			id: changeId,
			entity: { kind: "file", id: "file_a" },
			sectionId: "section",
			baseText: "The old text.",
			proposedText: null,
			origin: "authored",
			evidenceIds: [],
			verification: "unverified",
			anchors: [],
		})),
		patterns: [],
		paths: [{ id: "path_1", question: "Why?", stops: [], origin: "authored", edgeIds: [] }],
	};
}

/**
 * The made-up review at one of the comparisons it had: `cmp_0`, `cmp_1` and the latest, `cmp_2`.
 *
 * @param since Makes it the changes since that one.
 */
export function atComparison(comparisonId: string, since?: string): Review {
	const isLatest = comparisonId === "cmp_2" && since === undefined;
	const review = madeUpReview("review", since === undefined ? comparisonId : "cmp_between");
	const commits = { base: "2".repeat(40), head: "3".repeat(40) };
	return {
		...review,
		opensCommits: false,
		history: {
			comparisons: ["cmp_0", "cmp_1", "cmp_2"].map((id) => ({
				kind: "readable",
				comparisonId: id,
				...commits,
			})),
			opened: { comparisonId, since },
			...(!isLatest && { inLatest: { file_a: "file_a" } }),
		},
	};
}

/** A browser's storage in memory, and the texts it holds. */
export function memoryStorage() {
	const texts = new Map<string, string>();
	return {
		texts,
		getItem: (key: string) => texts.get(key) ?? null,
		setItem: (key: string, text: string) => void texts.set(key, text),
	};
}

/** A provider with nothing behind it but the reviews it's given, and no text of their files. */
export const inMemory = (reviews: Array<Review>, storage = memoryStorage()): ReviewProvider => ({
	open: async (reviewId, comparisonId, since) => {
		const review = reviews.find((held) => {
			const opened = openedIn(held);
			const isAsked = comparisonId === undefined || comparisonId === opened.comparisonId;
			return held.id === reviewId && isAsked && since === opened.since;
		});
		if (review === undefined) {
			throw new NotFoundError(`No ${reviewId} at ${comparisonId}.`);
		}
		return review;
	},
	patch: async (review, fileId) => {
		const file = review.manifest.files.find((changed) => changed.fileId === fileId);
		if (file === undefined) {
			throw new NotFoundError(`No change to ${fileId}.`);
		}
		return filePatch(file, review.manifest.comparison.id, { text: async () => undefined });
	},
	anchor: async (_, fileId, line) => anchorAt(fileId, line?.number),
	lines: async () => {
		throw new NoTextError("No text.");
	},
	...browserWork(
		browserStore(
			() => storage,
			browserLock(undefined),
			() => [],
		),
	),
	notices: ref([]),
	start: ref(),
	reached: () => {},
});
