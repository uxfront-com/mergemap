import type { DependencyEdge, SnapshotManifest } from "@mergemap/contracts";
import { readStandIn } from "@mergemap/review";
import type { EarlierWork } from "@mergemap/review";

/** The words for a path or a name, or the text itself when nothing was withheld. */
function wordsOf(text: string): string {
	const standIn = readStandIn(text);
	if (standIn === undefined) {
		return text;
	}
	switch (standIn.kind) {
		case "file":
			return standIn.side === "old" ? "A restricted path" : `Restricted file ${standIn.position}`;
		case "reference":
			return "a restricted name";
		default:
			return `Restricted ${standIn.kind} ${standIn.position}`;
	}
}
const pathWords = (path: string | null): string | null => (path === null ? null : wordsOf(path));

function edgeWords(edge: DependencyEdge): DependencyEdge {
	const { target } = edge;
	return target.kind === "unresolved"
		? { ...edge, target: { ...target, reference: wordsOf(target.reference) } }
		: edge;
}

const isWithheld = (path: string | null): boolean =>
	path !== null && readStandIn(path)?.kind === "file";

/** The files of a comparison, which each of them has a name in. */
type Files = Pick<SnapshotManifest, "files" | "unchangedFiles">;

const fileWords = ({ files, unchangedFiles }: Files): Files => ({
	files: files.map((file) => ({
		...file,
		oldPath: pathWords(file.oldPath),
		newPath: pathWords(file.newPath),
	})),
	unchangedFiles: unchangedFiles.map((file) => ({ ...file, path: wordsOf(file.path) })),
});

/** A manifest to show, and the files whose name was withheld from it, by their IDs. */
interface Worded {
	manifest: SnapshotManifest;
	withheld: ReadonlySet<string>;
}

/**
 * The manifest of a review that was sent, with words in place of each name that was withheld before
 * that. Every part of the page names things from the manifest, so each one shows the same words.
 */
export function withWords(manifest: SnapshotManifest): Worded {
	const { files, unchangedFiles, systems, subsystems, edges } = manifest;
	return {
		manifest: {
			...manifest,
			...fileWords(manifest),
			systems: systems.map((system) => ({ ...system, name: wordsOf(system.name) })),
			subsystems: subsystems.map((subsystem) => ({ ...subsystem, name: wordsOf(subsystem.name) })),
			edges: edges.map(edgeWords),
		},
		withheld: new Set([
			...files
				.filter(({ oldPath, newPath }) => isWithheld(newPath ?? oldPath))
				.map(({ fileId }) => fileId),
			...unchangedFiles.filter(({ path }) => isWithheld(path)).map(({ fileId }) => fileId),
		]),
	};
}

/** Earlier work with the same words in the places that name a file of an earlier comparison. */
export const earlierWithWords = (work: EarlierWork): EarlierWork => ({
	...work,
	comments: work.comments.map((comment) => ({
		...comment,
		...(comment.path !== undefined && { path: wordsOf(comment.path) }),
	})),
	findings: work.findings.map((finding) => ({ ...finding, files: fileWords(finding.files) })),
});
