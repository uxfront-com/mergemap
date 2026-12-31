import type { FilePatch } from "@mergemap/contracts";
import { defineStore } from "pinia";
import { shallowRef, watch } from "vue";

import { RestrictedError } from "../review/provider";
import type { Review } from "../review/provider";
import { useReviewProvider } from "./review";

export type PatchState =
	| { status: "loading" }
	| { status: "ready"; patch: FilePatch }
	/** The viewer may not read it, so another try gives the same. */
	| { status: "restricted" }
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
			if (error instanceof RestrictedError) {
				next = { status: "restricted" };
			} else {
				// oxlint-disable-next-line no-console -- the sentence on the page doesn't say why, and nothing else would.
				console.error(`The diff of ${fileId} couldn't be loaded.`, error);
				next = { status: "failed" };
			}
		}
		if (call === latest) {
			state.value = next;
		}
	};

	watch(
		() => provider.lost?.value,
		(lost) => {
			if (lost !== undefined) {
				latest += 1;
				state.value = { status: "loading" };
			}
		},
	);

	return { state, open };
});
