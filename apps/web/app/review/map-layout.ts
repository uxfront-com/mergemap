import type { SnapshotManifest } from "@mergemap/contracts";
import { createLayoutWorker } from "@mergemap/terrain";
import type { TerrainInput, TerrainLayout } from "@mergemap/terrain";

/** The layout of each open snapshot. It's outside every store, since a layout is large and fixed. */
const layouts = new WeakMap<SnapshotManifest, Promise<TerrainLayout>>();

async function layOut(input: TerrainInput): Promise<TerrainLayout> {
	const worker = createLayoutWorker();
	try {
		return await worker.layout(input);
	} finally {
		worker.close();
	}
}

/**
 * Lays a snapshot out in a worker, once. The changed lines belong to the snapshot too, so a later
 * call gets the first one's layout. A failure isn't kept, so the next call tries again.
 */
export function layoutOf(
	manifest: SnapshotManifest,
	changedLines?: Record<string, number>,
): Promise<TerrainLayout> {
	const known = layouts.get(manifest);
	if (known !== undefined) {
		return known;
	}
	const { systems, subsystems, files, unchangedFiles, edges } = manifest;
	const layout = layOut({
		systems,
		subsystems,
		files,
		unchangedFiles,
		edges,
		...(changedLines && { changedLines }),
	});
	layouts.set(manifest, layout);
	layout.catch(() => layouts.delete(manifest));
	return layout;
}
