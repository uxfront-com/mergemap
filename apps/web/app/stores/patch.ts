import type { FilePatch } from "@mergemap/contracts";
import { defineStore } from "pinia";
import { shallowRef, watch } from "vue";

import { RestrictedError } from "../review/provider";
import type { Review } from "../review/provider";
import { useReviewProvider } from "./review";

/** How many files are loaded ahead. Each costs a hosted reader 3 of their 5,000 hourly GitHub calls. */
const LOOK_AHEAD = 2;
/** The most changed lines of a file that is loaded ahead. */
const MAX_LINES_AHEAD = 5000;

export type PatchState =
	| { status: "loading" }
	| { status: "ready"; patch: FilePatch }
	/** The viewer may not read it, so another try gives the same. */
	| { status: "restricted" }
	| { status: "failed" };

/** A diff that is on its way, or here once it has its `patch`. One that failed isn't held. */
interface Held {
	readonly request: AbortController;
	readonly asked: Promise<FilePatch>;
	patch?: FilePatch;
}

/** Names the revision too, so a diff never shows in another one. */
const keyOf = ({ id, manifest }: Review, fileId: string): string =>
	JSON.stringify([id, manifest.snapshotId, fileId]);

/** The files to load ahead. One without a whole diff, or with a very long one, waits until it's opened. */
function filesAhead({ manifest }: Review, following: Array<string>): Array<string> {
	const next = following.slice(0, LOOK_AHEAD);
	const loadable = manifest.files.filter(
		({ fileId, patch, changedLines }) =>
			next.includes(fileId) &&
			patch === "complete" &&
			(changedLines === undefined || changedLines.added + changedLines.removed <= MAX_LINES_AHEAD),
	);
	return next.filter((fileId) => loadable.some((file) => file.fileId === fileId));
}

/** The open file's diff, and the next ones, which are in memory alone. */
export const usePatchStore = defineStore("patch", () => {
	const provider = useReviewProvider();
	const state = shallowRef<PatchState>({ status: "loading" });
	const held = new Map<string, Held>();
	let latest = 0;

	/** Ends and forgets each held diff, except for these. */
	const dropAllBut = (kept: ReadonlySet<string>): void => {
		for (const [key, { request }] of held) {
			if (!kept.has(key)) {
				held.delete(key);
				request.abort();
			}
		}
	};

	const ask = (review: Review, fileId: string): Promise<FilePatch> => {
		const key = keyOf(review, fileId);
		const request = new AbortController();
		const asked = provider.patch(review, fileId, request.signal);
		const diff: Held = { request, asked };
		held.set(key, diff);
		asked.then(
			(patch) => {
				diff.patch = patch;
			},
			() => {
				// Not swallowed: who opens the file waits for it too, and one loaded ahead is asked for again.
				if (held.get(key) === diff) {
					held.delete(key);
				}
			},
		);
		return asked;
	};

	/**
	 * Shows a file's diff, then loads the next ones. The latest call wins: it ends each request it
	 * doesn't need, and an answer for a file left behind is dropped.
	 *
	 * @param following The files the reviewer is likely to open next, the nearest first.
	 */
	const open = async (
		review: Review,
		fileId: string,
		following: Array<string> = [],
	): Promise<void> => {
		latest += 1;
		const call = latest;
		const ahead = filesAhead(review, following);
		dropAllBut(new Set([fileId, ...ahead].map((wanted) => keyOf(review, wanted))));

		const before = held.get(keyOf(review, fileId));
		if (before?.patch === undefined) {
			state.value = { status: "loading" };
			const askAgain = (error: unknown) => {
				if (call !== latest) {
					throw error;
				}
				return ask(review, fileId);
			};
			let next: PatchState;
			try {
				const patch = await (before?.asked.catch(askAgain) ?? ask(review, fileId));
				next = { status: "ready", patch };
			} catch (error) {
				if (call !== latest) {
					return;
				}
				if (error instanceof RestrictedError) {
					next = { status: "restricted" };
				} else {
					// oxlint-disable-next-line no-console -- the sentence on the page doesn't say why, and nothing else would.
					console.error(`The diff of ${fileId} couldn't be loaded.`, error);
					next = { status: "failed" };
				}
			}
			if (call !== latest) {
				return;
			}
			state.value = next;
		} else {
			state.value = { status: "ready", patch: before.patch };
		}

		for (const wanted of ahead) {
			if (!held.has(keyOf(review, wanted))) {
				void ask(review, wanted);
			}
		}
	};

	/** Ends every request and forgets every diff. */
	const leave = (): void => {
		latest += 1;
		dropAllBut(new Set());
		state.value = { status: "loading" };
	};

	watch(
		() => provider.lost?.value,
		(lost) => {
			if (lost !== undefined) {
				leave();
			}
		},
		// At once, so nothing of a lost review shows for even one more frame.
		{ flush: "sync" },
	);

	return { state, open, leave };
});
