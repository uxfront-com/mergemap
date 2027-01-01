import type { Pattern, ReviewAction, SnapshotManifest } from "@mergemap/contracts";
import { exceptionReasons, manifestDigest } from "@mergemap/review";

import type { Projected, SentIds } from "./project";
import { isPlainId } from "./text";

/** Stands for a reason in words that aren't Mergemap's own. */
const REASON_STAYS = "The reason stays on the machine that made this review.";

/** Every ID it compares is sent, so it's hexadecimal digits after one prefix. */
const byFileId = (a: { fileId: string }, b: { fileId: string }): number =>
	a.fileId < b.fileId ? -1 : 1;

const ownReasons: ReadonlySet<string> = new Set(Object.values(exceptionReasons));

/**
 * The ID of a group on the service: its place in the local list, from 0. The local one holds a
 * digest of the edit, which a guess of the edit would confirm.
 */
const sentGroupIdOf = (place: number): string => `pattern_${place + 1}`;

/**
 * A group as it's sent, from named fields: IDs, counts and Mergemap's own sentences, so it's the
 * same under every policy. Its edit quotes the source, so that always stays.
 *
 * @param place Its place in the local list, from 0.
 * @param sent The manifest it goes with.
 */
export async function projectGroup(
	{ ruleId, ruleVersion, candidates, matches, exceptions }: Pattern,
	place: number,
	{ comparison, files }: Pick<SnapshotManifest, "comparison" | "files">,
	fileIds: SentIds,
): Promise<Projected<Pattern>> {
	if (!isPlainId(ruleId) || !isPlainId(ruleVersion)) {
		return { problem: "shape" };
	}
	const patchDigests = new Map(files.map(({ fileId, patchDigest }) => [fileId, patchDigest]));
	const idOf = (localId: string): string => fileIds.sent.get(localId) ?? "";
	const named = [...candidates, ...[...matches, ...exceptions].map(({ fileId }) => fileId)];
	if (!named.every((localId) => patchDigests.has(idOf(localId)))) {
		return { problem: "not-in-snapshot" };
	}
	const tried = candidates.map(idOf).sort();
	const about = { id: sentGroupIdOf(place), ruleId, ruleVersion, comparisonId: comparison.id };
	const digest = await manifestDigest(
		about,
		tried.map((fileId) => ({ fileId, patchDigest: patchDigests.get(fileId) ?? "" })),
	);
	return {
		sent: {
			...about,
			manifestDigest: digest,
			candidates: tried,
			matches: matches
				.map(({ fileId, occurrences }) => ({ fileId: idOf(fileId), occurrences }))
				.sort(byFileId),
			exceptions: exceptions
				.map(({ fileId, reason }) => ({
					fileId: idOf(fileId),
					reason: ownReasons.has(reason) ? reason : REASON_STAYS,
				}))
				.sort(byFileId),
		},
	};
}

/** What names a group that a reviewer was shown. */
type ShownGroup = Pick<
	Extract<ReviewAction, { kind: "mark-group" }>,
	"patternId" | "manifestDigest"
>;

const shownAs = ({ id: patternId, manifestDigest: digest }: Pattern): ShownGroup => ({
	patternId,
	manifestDigest: digest,
});

const isShownAs =
	({ patternId, manifestDigest: digest }: ShownGroup) =>
	({ id, manifestDigest: current }: Pattern): boolean =>
		id === patternId && current === digest;

/** What the service has a group under, or nothing when it isn't one of the open review's. */
export function sentGroupOf(
	shown: ShownGroup,
	local: Array<Pattern>,
	sent: Array<Pattern>,
): ShownGroup | undefined {
	const place = local.findIndex(isShownAs(shown));
	const group = place === -1 ? undefined : sent.find(({ id }) => id === sentGroupIdOf(place));
	return group && shownAs(group);
}

/** The local group that one on the service stands for, or nothing when it isn't sent now. */
export function localGroupOf(
	shown: ShownGroup,
	local: Array<Pattern>,
	sent: Array<Pattern>,
): ShownGroup | undefined {
	const group = sent.find(isShownAs(shown));
	const known = local.find((_, place) => group?.id === sentGroupIdOf(place));
	return known && shownAs(known);
}
