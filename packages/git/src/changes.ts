import type { Comparison, FileChange } from "@mergemap/contracts";
import { patchDigest } from "@mergemap/review";
import type { ChangedPath } from "@mergemap/review";

import { BLOB_SIZE_LIMIT, blobSizes, decodeText, decodeUtf8, readBlobs } from "./blobs";
import { GitError } from "./error";
import type { Git } from "./process";
import { pairSameContent, pairSimilar, similarityCandidates } from "./renames";
import type { TreeFile } from "./renames";
import { checkObjectId } from "./revisions";

/** A path that differs between two trees. At least one side is there. */
interface Difference {
	old: TreeFile | null;
	new: TreeFile | null;
}

/** The mode Git prints for a side that has nothing at the path. */
const ABSENT_MODE = "000000";
const SUBMODULE_MODE = "160000";

/** A path as a string, which is what the contract carries. */
function decodePath(bytes: Buffer): string {
	const path = decodeUtf8(bytes);
	if (path === undefined) {
		const escaped = bytes
			.toString("latin1")
			.replaceAll(/[^ -~]/g, (byte) => `\\x${byte.charCodeAt(0).toString(16).padStart(2, "0")}`);
		throw new GitError(
			"unsupported-path",
			`The changed path "${escaped}" isn't valid UTF-8, so it can't be reviewed.`,
		);
	}
	return path;
}

/** Splits output where each field ends with a NUL byte. */
function* fieldsOf(output: Buffer): Generator<Buffer, void> {
	let start = 0;
	for (let end = output.indexOf(0); end !== -1; end = output.indexOf(0, start)) {
		yield output.subarray(start, end);
		start = end + 1;
	}
}

/** Every path that differs between two commits. It reads trees only, so no blob has to be there. */
async function differences(git: Git, base: string, head: string): Promise<Array<Difference>> {
	const output = await git.read([
		"diff-tree",
		"-r",
		"-z",
		"--raw",
		"--no-renames",
		"--no-abbrev",
		// Without this, a submodule's `ignore` setting drops it from the list.
		"--ignore-submodules=none",
		"--no-relative",
		"--no-ext-diff",
		"--no-textconv",
		base,
		head,
		"--",
	]);
	const found: Array<Difference> = [];
	const fields = fieldsOf(output);
	for (const header of fields) {
		// Each entry is `:<old mode> <new mode> <old ID> <new ID> <status>`, then its path.
		const [oldMode = "", newMode = "", oldBlob = "", newBlob = ""] = header
			.toString()
			.slice(1)
			.split(" ");
		const path = decodePath(fields.next().value ?? Buffer.alloc(0));
		found.push({
			old: oldMode === ABSENT_MODE ? null : { path, mode: oldMode, blob: oldBlob },
			new: newMode === ABSENT_MODE ? null : { path, mode: newMode, blob: newBlob },
		});
	}
	return found;
}

/** Replaces a removal and an addition with one entry for each rename. No path is ever dropped. */
function joinRenames(
	found: Array<Difference>,
	renames: Array<{ removed: TreeFile; added: TreeFile }>,
): Array<Difference> {
	const sourceOf = new Map(renames.map(({ removed, added }) => [added, removed]));
	const moved = new Set(sourceOf.values());
	return found.flatMap((entry) => {
		if (entry.old !== null && moved.has(entry.old)) {
			return [];
		}
		const source = entry.new === null ? undefined : sourceOf.get(entry.new);
		return [source === undefined ? entry : { old: source, new: entry.new }];
	});
}

function statusOf(entry: Difference): FileChange["status"] {
	if (entry.old === null) {
		return "added";
	}
	if (entry.new === null) {
		return "removed";
	}
	return entry.old.path === entry.new.path ? "modified" : "renamed";
}

/**
 * Every changed path between a comparison's base and head, each with whether its text is all
 * here. Only the two commits count: no setting, attributes file or uncommitted work does.
 *
 * @throws GitError `unsupported-path` when a changed path isn't valid UTF-8.
 */
export async function listChanges(
	git: Git,
	{ base, head }: Pick<Comparison, "base" | "head">,
): Promise<Array<ChangedPath>> {
	checkObjectId(base);
	checkObjectId(head);
	const found = await differences(git, base, head);

	const sides = found.flatMap((entry) => [entry.old, entry.new]);
	const blobs = new Set(sides.flatMap((side) => (side === null ? [] : [side.blob])));
	const sizes = await blobSizes(git, [...blobs]);
	const unpaired = {
		removed: found.flatMap((entry) => (entry.old && !entry.new ? [entry.old] : [])),
		added: found.flatMap((entry) => (entry.new && !entry.old ? [entry.new] : [])),
	};
	const sameContent = pairSameContent(unpaired);
	const candidates = similarityCandidates(unpaired, sameContent, sizes);

	const compared = new Set([...candidates.removed, ...candidates.added].map((file) => file.blob));
	const texts = new Map<string, string>();
	const binaries = new Set<string>();
	const readable = [...sizes].flatMap(([id, size]) => (size <= BLOB_SIZE_LIMIT ? [id] : []));
	await readBlobs(git, readable, (id, content) => {
		const text = decodeText(content);
		if (text === undefined) {
			binaries.add(id);
		} else if (compared.has(id)) {
			texts.set(id, text);
		}
	});

	const patchOf = (entry: Difference): FileChange["patch"] => {
		const present = [entry.old, entry.new].filter((side) => side !== null);
		// A submodule's ID names a commit in another repository, which is never opened.
		if (present.some(({ mode, blob }) => mode === SUBMODULE_MODE || !sizes.has(blob))) {
			return "inaccessible";
		}
		if (present.some(({ blob }) => (sizes.get(blob) ?? 0) > BLOB_SIZE_LIMIT)) {
			return "truncated";
		}
		return present.some(({ blob }) => binaries.has(blob)) ? "binary" : "complete";
	};
	const entries = joinRenames(found, [...sameContent, ...pairSimilar(candidates, texts)]);
	return Promise.all(
		entries.map(async (entry): Promise<ChangedPath> => {
			const change = {
				oldPath: entry.old?.path ?? null,
				newPath: entry.new?.path ?? null,
				oldBlob: entry.old?.blob ?? null,
				newBlob: entry.new?.blob ?? null,
				oldMode: entry.old?.mode ?? null,
				newMode: entry.new?.mode ?? null,
			};
			const patch = patchOf(entry);
			return {
				...change,
				status: statusOf(entry),
				patch,
				patchDigest: await patchDigest(change),
				coverage: patch === "complete" ? "complete" : "partial",
			};
		}),
	);
}
