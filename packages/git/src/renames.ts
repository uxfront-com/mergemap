import { splitLines } from "@mergemap/review";

// When a removed and an added path are one renamed file. Git's own search reads attributes files
// outside the two commits, picks one of several equal matches without saying so, and loads blobs
// of any size, so the rule is written here:
//
// 1. Same content. The blob is on exactly one removed and one added path.
// 2. Similar text, for the files step 1 left. The two share at least half of the larger one, and
//    no other file is as similar to either.
//
// Only paths of the same kind pair, and an empty file never does. Everything else stays a removal
// and an addition, so an uncertain rename shows both paths.

/** The mode of a symbolic link, whose text is the path it leads to. */
export const LINK_MODE = "120000";
/** The mode of a submodule, whose ID is a commit of another repository. */
export const SUBMODULE_MODE = "160000";

/** One side of a changed path: what a revision has there. */
export interface TreeFile {
	path: string;
	mode: string;
	blob: string;
}

/** A path that was removed and the path it is now at. */
export interface Rename {
	removed: TreeFile;
	added: TreeFile;
}

/** The removed and the added files a rename can still join. */
export interface Unpaired {
	removed: Array<TreeFile>;
	added: Array<TreeFile>;
}

/** The most pairs step 2 compares: what Git's own limit of 1,000 files a side allows. */
export const PAIR_LIMIT = 1_000_000;

/** The most content step 2 holds in memory at once. */
export const CONTENT_LIMIT = 50 * 1024 * 1024;

/** The ID of an empty blob, in a SHA-1 and in a SHA-256 repository. */
const emptyBlobs = new Set([
	"e69de29bb2d1d6434b8b29ae775ad8c2e48c5391",
	"473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813",
]);

/** What a mode says a path is. The digits after the first three are a file's permissions. */
const kindOf = (mode: string): string => mode.slice(0, 3);
const REGULAR_FILE = "100";

const contentOf = ({ mode, blob }: TreeFile): string => `${kindOf(mode)} ${blob}`;

function groupBy<T>(values: Array<T>, keyOf: (value: T) => string): Map<string, Array<T>> {
	const groups = new Map<string, Array<T>>();
	for (const value of values) {
		const key = keyOf(value);
		const group = groups.get(key);
		if (group === undefined) {
			groups.set(key, [value]);
		} else {
			group.push(value);
		}
	}
	return groups;
}

/** Step 1: joins the paths whose content is the same, where only one of each has it. */
export function pairSameContent({ removed, added }: Unpaired): Array<Rename> {
	const addedBy = groupBy(added, contentOf);
	const renames: Array<Rename> = [];
	for (const [content, [from, ...others]] of groupBy(removed, contentOf)) {
		const [to, ...otherTargets] = addedBy.get(content) ?? [];
		if (from && to && others.length + otherTargets.length === 0 && !emptyBlobs.has(from.blob)) {
			renames.push({ removed: from, added: to });
		}
	}
	return renames;
}

/** Whether two sizes leave room for half of the larger text to be shared. */
function canBeSimilar(size: number, other: number): boolean {
	// A CRLF ending has two bytes in a blob and counts as one, so a text can be half its blob.
	return 2 * Math.min(size, other) + 2 >= Math.max(size, other) / 2;
}

/** The files whose size is near enough to that of a file on the other side. */
function withNearSize(
	files: Array<TreeFile>,
	others: Array<TreeFile>,
	sizeOf: (file: TreeFile) => number,
): Array<TreeFile> {
	const sizes = others.map(sizeOf).sort((a, b) => a - b);
	return files.filter((file) => {
		const size = sizeOf(file);
		// The nearest sizes are the two around the place this one would take.
		let low = 0;
		let high = sizes.length;
		while (low < high) {
			const middle = (low + high) >>> 1;
			if ((sizes[middle] ?? 0) < size) {
				low = middle + 1;
			} else {
				high = middle;
			}
		}
		return [sizes[low - 1], sizes[low]].some(
			(other) => other !== undefined && canBeSimilar(size, other),
		);
	});
}

/**
 * The files step 2 compares, chosen before any content is read. None when the search could miss
 * the better match or would take too much: a blob has no size since it's missing, there are too
 * many pairs, or the content is too large.
 *
 * @param sizes The size of each blob in the local repository.
 */
export function similarityCandidates(
	unpaired: Unpaired,
	renames: Array<Rename>,
	sizes: Map<string, number>,
): Unpaired {
	const none: Unpaired = { removed: [], added: [] };
	const paired = new Set(renames.flatMap((rename) => [rename.removed, rename.added]));
	const isLeft = (file: TreeFile) =>
		kindOf(file.mode) === REGULAR_FILE && !paired.has(file) && !emptyBlobs.has(file.blob);
	const left = { removed: unpaired.removed.filter(isLeft), added: unpaired.added.filter(isLeft) };
	if ([...left.removed, ...left.added].some((file) => !sizes.has(file.blob))) {
		return none;
	}
	const sizeOf = (file: TreeFile) => sizes.get(file.blob) ?? 0;
	const removed = withNearSize(left.removed, left.added, sizeOf);
	const added = withNearSize(left.added, left.removed, sizeOf);
	const blobs = new Set([...removed, ...added].map((file) => file.blob));
	const content = [...blobs].reduce((total, blob) => total + (sizes.get(blob) ?? 0), 0);
	return removed.length * added.length > PAIR_LIMIT || content > CONTENT_LIMIT
		? none
		: { removed, added };
}

/** A text's bytes, and its lines with how often each is there. */
interface LineCounts {
	size: number;
	counts: Map<string, number>;
}

/** Counts a text's lines, with a CRLF ending read as LF. */
function countLines(text: string): LineCounts {
	const lines = text.replaceAll("\r\n", "\n");
	const counts = new Map<string, number>();
	for (const line of splitLines(lines)) {
		counts.set(line, (counts.get(line) ?? 0) + 1);
	}
	return { size: Buffer.byteLength(lines), counts };
}

/** The file most similar to one file, or nothing while two are equally so. */
interface Best {
	score: number;
	match: number | undefined;
}

function offer(best: Array<Best>, index: number, score: number, match: number): void {
	const current = best[index];
	if (current === undefined || score > current.score) {
		best[index] = { score, match };
	} else if (score === current.score) {
		current.match = undefined;
	}
}

/**
 * Step 2: joins the files whose text is similar. The score is the bytes of the lines both texts
 * have, counting repeats, over the bytes of the larger text.
 *
 * @param texts The text of each blob. A file without one is binary, and stays unpaired.
 */
export function pairSimilar(candidates: Unpaired, texts: Map<string, string>): Array<Rename> {
	const withText = (files: Array<TreeFile>) =>
		files.flatMap((file) => {
			const text = texts.get(file.blob);
			return text === undefined ? [] : [{ file, ...countLines(text) }];
		});
	const removed = withText(candidates.removed);
	const added = withText(candidates.added);

	// From each line to the removed files that have it, since comparing each pair in turn is far slower.
	const index = new Map<string, Array<{ from: number; count: number }>>();
	removed.forEach(({ counts }, from) => {
		for (const [line, count] of counts) {
			const places = index.get(line);
			if (places === undefined) {
				index.set(line, [{ from, count }]);
			} else {
				places.push({ from, count });
			}
		}
	});

	const bestOfRemoved: Array<Best> = [];
	const bestOfAdded: Array<Best> = [];
	added.forEach(({ size, counts }, to) => {
		const shared = new Float64Array(removed.length);
		for (const [line, count] of counts) {
			const places = index.get(line);
			if (places === undefined) {
				continue;
			}
			const bytes = Buffer.byteLength(line);
			for (const place of places) {
				shared[place.from] = (shared[place.from] ?? 0) + bytes * Math.min(count, place.count);
			}
		}
		shared.forEach((bytes, from) => {
			const larger = Math.max(size, removed[from]?.size ?? 0);
			if (bytes * 2 >= larger) {
				offer(bestOfRemoved, from, bytes / larger, to);
				offer(bestOfAdded, to, bytes / larger, from);
			}
		});
	});

	return added.flatMap(({ file }, to) => {
		const from = bestOfAdded[to]?.match;
		const source = from === undefined ? undefined : removed[from];
		return from !== undefined && source !== undefined && bestOfRemoved[from]?.match === to
			? [{ removed: source.file, added: file }]
			: [];
	});
}
