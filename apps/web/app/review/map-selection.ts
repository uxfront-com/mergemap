import type { SnapshotManifest } from "@mergemap/contracts";
import type { TerrainPoint } from "@mergemap/terrain";

import type { Scope } from "./address";

/** A group shows among single files, so it opens one of them at their scope. */
const scopeOf: Record<TerrainPoint["kind"], Scope> = {
	system: "system",
	subsystem: "subsystem",
	file: "file",
	group: "file",
};

/**
 * What choosing a point on the map opens: the open file when the point holds it, or else the
 * point's first file in the manifest's own order. A point with no changed file opens nothing.
 */
export function mapSelection(
	manifest: SnapshotManifest,
	{ kind, fileIds }: Pick<TerrainPoint, "kind" | "fileIds">,
	openFileId?: string,
): { fileId: string; scope: Scope } | undefined {
	const held = new Set(fileIds);
	const files = manifest.files.filter(({ fileId }) => held.has(fileId));
	const file = files.find(({ fileId }) => fileId === openFileId) ?? files[0];
	return file && { fileId: file.fileId, scope: scopeOf[kind] };
}
