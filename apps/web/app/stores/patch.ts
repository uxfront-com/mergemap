import type { FilePatch } from "@mergemap/contracts";
import { defineStore } from "pinia";
import { shallowRef } from "vue";

import type { Review } from "../review/provider";
import { useReviewProvider } from "./review";

export type PatchState =
	| { status: "loading" }
	| { status: "ready"; patch: FilePatch }
	| { status: "failed" };

/** The open file's diff. */
export const usePatchStore = defineStore("patch", () => {
	const provider = useReviewProvider();
	const state = shallowRef<PatchState>({ status: "loading" });
	let latest = 0;

	/** Loads a file's diff. The latest call wins, so an answer for a file left behind is dropped. */
	const open = async (review: Review, fileId: string): Promise<void> => {
		latest += 1;
		const call = latest;
		state.value = { status: "loading" };
		let next: PatchState;
		try {
			next = { status: "ready", patch: await provider.patch(review, fileId) };
		} catch (error) {
			// oxlint-disable-next-line no-console -- the sentence on the page doesn't say why, and nothing else would.
			console.error(`The diff of ${fileId} couldn't be loaded.`, error);
			next = { status: "failed" };
		}
		if (call === latest) {
			state.value = next;
		}
	};

	return { state, open };
});
