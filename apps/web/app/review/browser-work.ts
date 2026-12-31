import type { ReviewMark } from "@mergemap/contracts";
import { applyBatch, markFile, undoBatch, unmarkFile } from "@mergemap/review";
import type { BatchResult, MarkRequest, MarkScope } from "@mergemap/review";
import { computed } from "vue";

import type { BrowserStore } from "./browser-store";
import { anchorIn, withComment, withDraft, withoutComment } from "./notes";
import type { Notes, Review, ReviewProvider } from "./provider";

/** What one click asks for. Each has an operation of its own, so repeating a click counts. */
const requestOn = ({ scope: { reviewId, reviewerId } }: Review): MarkRequest => ({
	reviewId,
	reviewerId,
	actorId: reviewerId,
	operationId: crypto.randomUUID(),
	at: new Date().toISOString(),
});

/** Whose notes hold a review's findings: those on the whole pull request, whatever is open. */
const findingsScope = ({ scope, full }: Review): MarkScope => ({
	...scope,
	comparisonId: full.comparison.id,
});

/** Saves a reviewer's work in this browser, and says when the browser refuses it. */
export function browserWork({
	marks,
	notes,
	saving,
}: BrowserStore): Pick<
	ReviewProvider,
	"work" | "marksGroups" | "resolvesFindings" | "savedWhere" | "problem"
> {
	const listMarks = (scope: MarkScope): Promise<Array<ReviewMark>> =>
		marks.transaction(scope, (saved) => saved.list());
	const change = ({ scope }: Review, how: (saved: Notes) => Notes): Promise<Notes> =>
		notes.update(scope, how);

	return {
		savedWhere: "in this browser",
		marksGroups: true,
		resolvesFindings: true,
		problem: computed(() =>
			saving.value
				? undefined
				: "This browser can't save your work. It's kept until you close this page.",
		),
		work: {
			async read({ scope }, comparisonId = scope.comparisonId) {
				const on = { ...scope, comparisonId };
				const [savedMarks, savedNotes] = await Promise.all([listMarks(on), notes.read(on)]);
				return { marks: savedMarks, notes: savedNotes };
			},
			async mark(review, fileId, contextDigest) {
				const { manifest, scope } = review;
				const file = manifest.files.find((changed) => changed.fileId === fileId);
				if (file === undefined) {
					throw new Error(`The review changes no file ${fileId}.`);
				}
				const request = { ...requestOn(review), contextDigest };
				await markFile(request, file, scope.comparisonId, marks);
				return listMarks(scope);
			},
			async unmark(review, fileId) {
				const { scope } = review;
				const { comparisonId } = scope;
				await unmarkFile({ ...requestOn(review), comparisonId, fileId }, marks);
				return listMarks(scope);
			},
			async markGroup(review, { id, manifestDigest }) {
				const { scope, manifest, patterns } = review;
				const pattern = patterns.find((current) => current.id === id);
				const request = { ...requestOn(review), batchId: crypto.randomUUID(), manifestDigest };
				const result: BatchResult =
					pattern === undefined
						? { ok: false, reason: "stale-preview", fileIds: [] }
						: await applyBatch(request, { pattern, files: manifest.files }, marks);
				return { result, marks: await listMarks(scope) };
			},
			async undoGroup(review, batchId) {
				const { scope } = review;
				const { comparisonId } = scope;
				const { removed } = await undoBatch({ ...requestOn(review), comparisonId, batchId }, marks);
				return { removed: removed.length, marks: await listMarks(scope) };
			},
			async keepDraft(review, place, body) {
				const anchor = await anchorIn(place);
				return change(review, (saved) => withDraft(saved, anchor, body));
			},
			async addComment(review, place, body) {
				const anchor = await anchorIn(place);
				const comment = {
					id: crypto.randomUUID(),
					anchor,
					body,
					at: new Date().toISOString(),
				};
				return change(review, (saved) => withComment(saved, comment));
			},
			removeComment: (review, id) => change(review, (saved) => withoutComment(saved, id)),
			restoreComment: (review, comment) =>
				change(review, (saved) => ({ ...saved, comments: [...saved.comments, comment] })),
			decide(review, kind, body) {
				const { id: comparisonId, head } = review.manifest.comparison;
				const at = new Date().toISOString();
				return change(review, (saved) => ({
					...saved,
					decision: { kind, body, comparisonId, head, at },
				}));
			},
			setResolved: (review, evidenceId, isResolved) =>
				notes.update(findingsScope(review), (saved) => {
					const others = (saved.resolvedFindings ?? []).filter(
						(finding) => finding.evidenceId !== evidenceId,
					);
					const added = isResolved ? [{ evidenceId, at: new Date().toISOString() }] : [];
					return { ...saved, resolvedFindings: [...others, ...added] };
				}),
		},
	};
}
