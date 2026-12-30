import type { TerrainInput, TerrainLayout } from "./layout";
import type { LayoutRequest, LayoutResponse } from "./worker";

/** Lays reviews out in a worker of its own. */
export interface LayoutWorker {
	/**
	 * Resolves to what `layoutTerrain` gives, and rejects with the name and message of what it
	 * throws. It also rejects when the worker fails or closes.
	 */
	layout(input: TerrainInput): Promise<TerrainLayout>;
	/** Stops the worker. A layout still open rejects. */
	close(): void;
}

interface OpenRequest {
	resolve(layout: TerrainLayout): void;
	reject(reason: unknown): void;
}

/** Starts a worker, so a large review's layout never holds up the page. */
export function createLayoutWorker(): LayoutWorker {
	const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
	const open = new Map<number, OpenRequest>();
	let lastId = 0;
	let stopped: Error | undefined;

	const stop = (reason: Error): void => {
		stopped ??= reason;
		worker.terminate();
		for (const { reject } of open.values()) {
			reject(reason);
		}
		open.clear();
	};

	worker.addEventListener("message", ({ data }: MessageEvent<LayoutResponse>) => {
		const request = open.get(data.id);
		open.delete(data.id);
		if ("layout" in data) {
			request?.resolve(data.layout);
		} else {
			const { name, message } = data.error;
			request?.reject(Object.assign(new Error(message), { name }));
		}
	});
	worker.addEventListener("error", ({ message }) => {
		stop(new Error(`The layout worker failed: ${message || "it gave no reason"}.`));
	});
	worker.addEventListener("messageerror", () => {
		stop(new Error("The layout worker sent a message that can't be read."));
	});

	return {
		async layout(input) {
			if (stopped !== undefined) {
				throw stopped;
			}
			lastId += 1;
			const request: LayoutRequest = { id: lastId, input };
			return new Promise((resolve, reject) => {
				open.set(request.id, { resolve, reject });
				try {
					worker.postMessage(request);
				} catch (error) {
					// The input can't be cloned, like a reactive proxy, so no answer will come.
					open.delete(request.id);
					reject(error);
				}
			});
		},
		close() {
			stop(new Error("The layout worker was closed."));
		},
	};
}
