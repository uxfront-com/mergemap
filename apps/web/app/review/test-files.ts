import type { DependencyEdge, SnapshotManifest } from "@mergemap/contracts";

import { pathOf } from "./selection";

const inTestFolder = /(?:^|\/)(?:tests?|specs?|__tests__|e2e)\//i;
const named = /(?:^|\/)test_[^/]+$|[._-](?:test|spec)\.[^/.]+$/i;
/** `UserTests.java`. The capital tells it from `Latest.java`. */
const namedInCapitals = /Tests?\.(?:java|kt|cs)$/;

/** Whether a path is a test's, which only its name says: the contract has no field for it. */
export const isTestPath = (path: string): boolean =>
	[inTestFolder, named, namedInCapitals].some((rule) => rule.test(path));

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
