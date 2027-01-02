import { SCHEMA_VERSION } from "@mergemap/contracts";
import type { Evidence, FileChange, FilePatch, SnapshotManifest } from "@mergemap/contracts";
import { filePatch, patchDigest } from "@mergemap/review";

/** A small review for a host to hold in a test, with everything the host has to give back. */
export interface MadeUpReview {
	reviewId: string;
	title: string;
	manifest: SnapshotManifest;
	/** The patch of each changed file that has one saved. */
	patches: Array<FilePatch>;
	/** The record of each ID in the manifest's `evidenceIds`. */
	evidence: Array<Evidence>;
	/** The text of each blob that has one, under the ID Git gives that text. */
	texts: Record<string, string>;
}

/** The files of the made-up review, by what each one is there for. */
export const files = {
	/** A changed file with its patch and both texts. */
	changed: "file_changed",
	/** A binary file, which has no patch. */
	binary: "file_binary",
	/** A file whose patch the manifest says is complete, and nobody saved. */
	lost: "file_lost",
	/** A file the review leaves as it is. */
	unchanged: "file_unchanged",
} as const;

export const blobs = {
	changedOld: "c1c569b1a7aac742ec14adb7ccabfca8e79e2d8a",
	changedNew: "91294274ca8cee7b91f8175272f6387da23bf54f",
	/** The changed file's text in `pushedOn`. */
	changedLater: "5c1ca272560e205138425de8ac81791dd6e1b41c",
	unchanged: "f2a297370328d9a1a046c38bd053789686cae056",
	lostOld: "3b699547d6f71aefab878f254868d8e0e137492e",
	lostNew: "1acf67439f103094f1c020f5bd1c7d60c58e2f68",
	binaryOld: "cf95a5dfccf88a8549fc191a821765a6846335dd",
	binaryNew: "8cba8f8a831c0590aeb877530f278f4f845b4b4b",
} as const;

const texts = {
	[blobs.changedOld]:
		"export const limit = 1;\nexport const retries = 2;\nexport function run() {}\n",
	[blobs.changedNew]:
		"export const limit = 1;\nexport const retries = 3;\nexport function run() {}\nexport function stop() {}\n",
	[blobs.changedLater]:
		"export const limit = 2;\nexport const retries = 3;\nexport function run() {}\nexport function stop() {}\n",
	[blobs.unchanged]: 'export const name = "same";\n',
	[blobs.lostOld]: "export const lost = 1;\n",
	[blobs.lostNew]: "export const lost = 2;\n",
} satisfies MadeUpReview["texts"];

/** The one finding of the made-up review: its text cites a line that the head doesn't have. */
const finding: Evidence = {
	id: "ev_1",
	kind: "rule",
	revision: "c".repeat(40),
	source: "personal-runner",
	recordedAt: "2026-01-02T09:00:00.000Z",
	summary:
		"The section `retries` of the subsystem `jobs` cites `retries`, which the head revision doesn't have.",
	anchors: [
		{
			comparisonId: "cmp_1",
			fileId: files.changed,
			blob: blobs.changedOld,
			state: "current",
			target: {
				kind: "lines",
				side: "old",
				startLine: 2,
				endLine: 2,
				contextDigest: "sha256:a34ad107949de73fdb9d255aaeee0f3999ce07ef4b2eab4ce40923c89f324669",
			},
		},
	],
};

async function modified(
	about: Pick<FileChange, "fileId" | "patch" | "coverage">,
	path: string,
	oldBlob: string,
	newBlob: string,
): Promise<FileChange> {
	const sides = {
		oldPath: path,
		newPath: path,
		oldBlob,
		newBlob,
		oldMode: "100644",
		newMode: "100644",
	} as const;
	return {
		...about,
		...sides,
		status: "modified",
		patchDigest: await patchDigest(sides),
		ownerIds: [],
	};
}

/** Makes the review. Each call gives a new one with the same content. */
export async function madeUpReview(reviewId = "rev_1"): Promise<MadeUpReview> {
	const complete = { patch: "complete", coverage: "complete" } as const;
	const changed = await modified(
		{ fileId: files.changed, ...complete },
		"src/changed.ts",
		blobs.changedOld,
		blobs.changedNew,
	);
	const manifest: SnapshotManifest = {
		schemaVersion: SCHEMA_VERSION,
		snapshotId: "snap_1",
		comparison: {
			id: "cmp_1",
			repositoryId: "repo_1",
			targetTip: "a".repeat(40),
			base: "b".repeat(40),
			head: "c".repeat(40),
			method: "merge-base",
			permissions: { base: "full", head: "full" },
			engineVersion: "0.1.0",
			configurationVersion: "1",
			schemaVersion: SCHEMA_VERSION,
		},
		analyzers: [],
		systems: [],
		subsystems: [],
		ownership: { base: { source: "directories" }, head: { source: "directories" } },
		files: [
			changed,
			await modified(
				{ fileId: files.binary, patch: "binary", coverage: "partial" },
				"logo.png",
				blobs.binaryOld,
				blobs.binaryNew,
			),
			await modified(
				{ fileId: files.lost, ...complete },
				"src/lost.ts",
				blobs.lostOld,
				blobs.lostNew,
			),
		],
		unchangedFiles: [
			{ fileId: files.unchanged, path: "src/same.ts", blob: blobs.unchanged, ownerIds: [] },
		],
		edges: [],
		coverage: [],
		evidenceIds: [finding.id],
	};
	const review: MadeUpReview = {
		reviewId,
		title: "limit-retries",
		manifest,
		patches: [],
		evidence: [finding],
		texts: { ...texts },
	};
	const sources = { text: async (blob: string) => review.texts[blob] };
	review.patches.push(await filePatch(changed, manifest.comparison.id, sources));
	return review;
}

/** The manifest of the same review once its head has moved: another snapshot and comparison. */
export function movedOn({ manifest }: MadeUpReview): SnapshotManifest {
	const comparison = { ...manifest.comparison, id: "cmp_2", head: "d".repeat(40) };
	return { ...manifest, snapshotId: "snap_2", comparison };
}

/**
 * The manifest of the same review after a push that matters to its files: `files.changed` has
 * another text, and `files.binary` is as it was on the base, so it isn't in the list any more.
 */
export async function pushedOn(review: MadeUpReview): Promise<SnapshotManifest> {
	const moved = movedOn(review);
	const [changed, , lost] = moved.files;
	if (changed === undefined || lost === undefined) {
		throw new Error("The made-up review has three files.");
	}
	const later = { ...changed, newBlob: blobs.changedLater };
	return { ...moved, files: [{ ...later, patchDigest: await patchDigest(later) }, lost] };
}
