import { layoutTerrain } from "./layout";
import type { TerrainInput, TerrainLayout } from "./layout";

/** One review to lay out. The answer carries the same ID. */
export interface LayoutRequest {
	id: number;
	input: TerrainInput;
}

export type LayoutResponse =
	| { id: number; layout: TerrainLayout }
	| { id: number; error: { name: string; message: string } };

function answer({ id, input }: LayoutRequest): LayoutResponse {
	try {
		return { id, layout: layoutTerrain(input) };
	} catch (error) {
		const { name, message } = error instanceof Error ? error : new Error(String(error));
		return { id, error: { name, message } };
	}
}

addEventListener("message", ({ data }: MessageEvent<LayoutRequest>) => {
	postMessage(answer(data));
});
