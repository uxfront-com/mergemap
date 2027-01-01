import type { ReviewMark } from "@mergemap/contracts";
import { isActive, knownPathOf, ruleDigest, ruleVersions } from "@mergemap/review";

import { localContextDigest } from "./project";
import { LOCAL_ACTOR } from "./read-back";
import type { LocalReview } from "./read-back";
import { readMarks } from "./service";
import type { Pinned, SyncService } from "./service";
import { projectReview } from "./sync";

/**
 * Reads the account's active marks on the pinned comparison from the service, with the IDs and the
 * digests this machine knows them by. A mark on the rule of a group has the same digest on both
 * sides, and any other one has the digest that `readBack` would give it. Each keeps its history.
 *
 * A file whose name is withheld is left out, since the service can't tell it from another one on the
 * next comparison. So is every mark when the service shows another comparison by now.
 *
 * @throws SyncServiceError when the service can't be reached or refuses.
 */
export async function readHostedMarks({
	service,
	pinned,
	localPolicy,
	accountId,
	review,
}: {
	service: SyncService;
	pinned: Pinned;
	localPolicy: unknown;
	accountId: string;
	review: LocalReview;
}): Promise<Array<ReviewMark>> {
	const marks = await readMarks(service, pinned.reviewId, pinned.comparison.id);
	const projection = await projectReview(review, pinned, localPolicy);
	if (marks === undefined || "failed" in projection) {
		return [];
	}
	const { scope } = projection;
	const files = new Map(review.manifest.files.map((file) => [file.fileId, file]));
	const namedIds = new Set(
		scope.sent.manifest.files.flatMap((file) =>
			knownPathOf(file) === undefined ? [] : [file.fileId],
		),
	);
	const rules = new Set(
		await Promise.all(Object.entries(ruleVersions).map(([id, version]) => ruleDigest(id, version))),
	);
	const known = marks.map(async (mark): Promise<Array<ReviewMark>> => {
		const file = files.get(scope.fileIds.local.get(mark.fileId) ?? "");
		if (
			file === undefined ||
			!namedIds.has(mark.fileId) ||
			!isActive(mark) ||
			mark.reviewerId !== accountId ||
			mark.comparisonId !== pinned.comparison.id
		) {
			return [];
		}
		const { fileId, patchDigest } = file;
		const { contextDigest } = mark;
		return [
			{
				...mark,
				reviewId: review.reviewId,
				reviewerId: LOCAL_ACTOR,
				comparisonId: review.manifest.comparison.id,
				fileId,
				patchDigest,
				contextDigest: rules.has(contextDigest)
					? contextDigest
					: await localContextDigest({ fileId, contextDigest }, scope),
				history: mark.history.map((entry) => ({
					...entry,
					actorId: entry.actorId === accountId ? LOCAL_ACTOR : entry.actorId,
				})),
			},
		];
	});
	return (await Promise.all(known)).flat();
}
