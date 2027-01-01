import type { DependencyEdge, SnapshotManifest } from "@mergemap/contracts";
import { isTestPath } from "@mergemap/review";

import { pathOf } from "./selection";

/** The test files of a review, changed or not, by their IDs. */
export const testFiles = ({
	files,
	unchangedFiles,
}: Pick<SnapshotManifest, "files" | "unchangedFiles">): Set<string> =>
	new Set([
		...files.filter((file) => isTestPath(pathOf(file))).map(({ fileId }) => fileId),
		...unchangedFiles.filter(({ path }) => isTestPath(path)).map(({ fileId }) => fileId),
	]);

/** Some edges by whether the map shows them. */
interface EdgesByShown<Edge> {
	shown: Array<Edge>;
	hidden: Array<Edge>;
}

/** Some edges by whether either end is a hidden file. */
export function edgesByShown<Edge extends DependencyEdge>(
	edges: Array<Edge>,
	hidden: ReadonlySet<string>,
): EdgesByShown<Edge> {
	const isHidden = ({ sourceFileId, target }: Edge): boolean =>
		hidden.has(sourceFileId) || (target.kind === "file" && hidden.has(target.fileId));
	return {
		shown: edges.filter((edge) => !isHidden(edge)),
		hidden: edges.filter(isHidden),
	};
}
