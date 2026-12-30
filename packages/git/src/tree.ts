import { decodeUtf8 } from "./blobs";
import { fieldsOf } from "./changes";
import type { Git } from "./process";
import type { TreeFile } from "./renames";
import { checkObjectId } from "./revisions";

/** Every file of a commit. A submodule is one entry, and its `blob` is a commit elsewhere. */
export async function listFiles(git: Git, commit: string): Promise<Array<TreeFile>> {
	checkObjectId(commit);
	const output = await git.read(["ls-tree", "-r", "-z", "--full-tree", commit]);
	const files: Array<TreeFile> = [];
	for (const entry of fieldsOf(output)) {
		// Each entry is `<mode> <type> <ID>`, a tab and the path.
		const tab = entry.indexOf("\t");
		const [mode = "", , blob = ""] = entry.toString("utf8", 0, tab).split(" ");
		const path = decodeUtf8(entry.subarray(tab + 1));
		if (path !== undefined) {
			files.push({ path, mode, blob });
		}
	}
	return files;
}
