import { decodeUtf8 } from "./blobs";
import { fieldsOf } from "./changes";
import type { Git } from "./process";
import type { TreeFile } from "./renames";
import { checkObjectId } from "./revisions";

/** A file of a revision. */
export interface ListedFile extends TreeFile {
	/** In bytes. 0 for a submodule, and for a blob this clone doesn't have. */
	size: number;
}

/** Every file of a commit. A submodule is one entry, and its `blob` is a commit elsewhere. */
export async function listFiles(git: Git, commit: string): Promise<Array<ListedFile>> {
	checkObjectId(commit);
	const output = await git.read(["ls-tree", "-r", "-l", "-z", "--full-tree", commit]);
	const files: Array<ListedFile> = [];
	for (const entry of fieldsOf(output)) {
		// Each entry is `<mode> <type> <ID> <size>`, a tab and the path. Spaces line the sizes up, and
		// where there is none Git prints `-` or `BAD`.
		const tab = entry.indexOf("\t");
		const [mode = "", , blob = "", size] = entry.toString("utf8", 0, tab).split(/ +/);
		const path = decodeUtf8(entry.subarray(tab + 1));
		if (path !== undefined) {
			files.push({ path, mode, blob, size: Number(size) || 0 });
		}
	}
	return files;
}
