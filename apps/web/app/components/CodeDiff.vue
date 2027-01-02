<script setup lang="ts">
import { MessageSquarePlus, MessageSquareText, Square, SquareCheck } from "@lucide/vue";
import type { Anchor, Evidence } from "@mergemap/contracts";
import { isOnOtherRevision } from "@mergemap/review";
import type { EarlierComment, FileLines, LineRange } from "@mergemap/review";
import { UiButton } from "@mergemap/ui";
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch, watchPostEffect } from "vue";

import { lineName } from "../review/address";
import type { FileLine } from "../review/address";
import { codeHunks, patchMessage } from "../review/code-lines";
import type { CodeLine } from "../review/code-lines";
import { unanalyzed } from "../review/coverage";
import { reopenedText } from "../review/earlier";
import { isReadOnly } from "../review/opened";
import { linesAt, placeNotes } from "../review/placement";
import type { TopNote } from "../review/placement";
import { citedPlaces, linesOn, lineText } from "../review/places";
import type { CitedPlace } from "../review/places";
import type { Place, Review, ReviewProvider, Spot } from "../review/provider";
import { rowAfterKey } from "../review/row-window";
import type { Selected, SelectedFile } from "../review/selection";
import { useEarlierStore } from "../stores/earlier";
import type { PatchState } from "../stores/patch";
import { useSyncStore } from "../stores/sync";
import { isSamePlace } from "../stores/work";
import type { Comment } from "../stores/work";
import CitedLines from "./CitedLines.vue";
import CommentEditor from "./CommentEditor.vue";
import CommentNote from "./CommentNote.vue";
import EvidenceNote from "./EvidenceNote.vue";
import FindInDiff from "./FindInDiff.vue";
import { useLineSelection } from "./line-selection";
import ListPages from "./ListPages.vue";
import { useMeasuredHeight } from "./measured-height";
import SyncStatus from "./SyncStatus.vue";
import { useWindowedRows } from "./windowed-rows";

/** One file at a time, so the reader keys it by the file's ID. */
const {
	review,
	file,
	selected,
	patch,
	names,
	comments,
	drafts,
	unsaved,
	isMarked,
	anchorOf,
	linesOf,
	keepDraft,
	addComment,
} = defineProps<{
	review: Review;
	file: SelectedFile;
	selected: Selected;
	patch: PatchState;
	/** What each file goes by. */
	names: Map<string, string>;
	comments: Array<Comment>;
	drafts: Array<{ anchor: Anchor; body: string }>;
	/** The drafts whose last text wasn't saved, which is still what the reviewer wrote. */
	unsaved: Array<Spot & { body: string }>;
	isMarked: boolean;
	isSaved: boolean;
	savedWhere: ReviewProvider["savedWhere"];
	/** Saves an unsent comment. */
	keepDraft: (anchor: Place, body: string) => Promise<boolean>;
	/** Adds a comment, and says whether that was saved. */
	addComment: (anchor: Place, body: string) => Promise<boolean>;
	/** Gives the anchor of a line, or of the whole file. It rejects a line the file doesn't have. */
	anchorOf: (line?: FileLine) => Promise<Anchor>;
	/** Reads some lines of the file, which the diff may not have. */
	linesOf: (range: LineRange) => Promise<FileLines>;
}>();
const emit = defineEmits<{
	retry: [];
	toggle: [];
	follow: [place: CitedPlace];
	remove: [comment: Comment];
	restore: [comment: Comment];
	/** The file's diff is on the page, or the sentence that takes its place. */
	shown: [];
}>();

const sync = useSyncStore();
const earlier = useEarlierStore();
/** Why the file has to be read again, while it does. */
const reopened = computed(() => earlier.reopened.find(({ fileId }) => fileId === file.fileId));
/** Nothing can be written here, so the lines themselves take the keys that their buttons have. */
const readOnly = computed(() => isReadOnly(review));
const markStanding = computed(() => sync.ofMark(file.fileId, isMarked));

const change = computed(() => review.manifest.files.find(({ fileId }) => fileId === file.fileId));
const ready = computed(() => (patch.status === "ready" ? patch.patch : undefined));
const hunks = computed(() =>
	ready.value?.content.kind === "hunks" ? codeHunks(ready.value.content.hunks) : [],
);
const lines = computed(() => hunks.value.flatMap((hunk) => hunk.lines));
/** Where each line is in the diff, by its name on each side. */
const indexes = computed(
	() => new Map(lines.value.flatMap(({ names: all }, index) => all.map((name) => [name, index]))),
);
/** How many unchanged lines come before a line, for the first line of each hunk. */
const skipped = computed(() => {
	const counts = new Map<number, number>();
	let index = 0;
	for (const hunk of hunks.value) {
		if (hunk.skipped > 0) {
			counts.set(index, hunk.skipped);
		}
		index += hunk.lines.length;
	}
	return counts;
});
const message = computed(() => ready.value && patchMessage(ready.value));
const unanalyzedNote = computed(() => unanalyzed(review.manifest).get(file.fileId));

watchPostEffect(() => {
	if (ready.value !== undefined && change.value !== undefined) {
		emit("shown");
	}
});

/** The comment removed last, which keeps its place until the reader goes on. */
const removed = shallowRef<Comment>();

type Note =
	| { kind: "evidence"; key: string; evidence: Evidence; others: Array<CitedPlace> }
	| {
			kind: "comment";
			key: string;
			comment: Comment;
			where: string;
			/** Set for one from before the review moved on. */
			earlier?: EarlierComment;
	  };

const onFile = ({ fileId }: Anchor): boolean => fileId === file.fileId;
const whereOf = (anchor: Anchor): string => lineText(anchor) ?? "this file";

const evidenceNotes = computed(() =>
	review.evidence.flatMap((evidence) => {
		const places = citedPlaces(evidence, names, review.full);
		return places
			.filter(({ anchor }) => onFile(anchor))
			.map(({ anchor }, index) => ({
				anchor,
				item: {
					kind: "evidence",
					key: `${evidence.id} ${index}`,
					evidence,
					others: places.filter((place) => place.anchor !== anchor),
				} satisfies Note,
			}));
	}),
);
const commentNotes = computed(() => {
	const isBack = comments.some(({ id }) => id === removed.value?.id);
	return [...comments, ...(removed.value && !isBack ? [removed.value] : [])]
		.filter(({ anchor }) => onFile(anchor))
		.sort((a, b) => (a.at < b.at ? -1 : 1))
		.map((comment) => ({
			anchor: comment.anchor,
			item: {
				kind: "comment",
				key: comment.id,
				comment,
				where: whereOf(comment.anchor),
			} satisfies Note,
		}));
});
const isRemoved = ({ id }: Comment): boolean => comments.every((comment) => comment.id !== id);
/** The comments from before the review moved on, each with its place here when it has one. */
const earlierNotes = computed(() =>
	earlier.comments
		.filter(({ fileId }) => fileId === file.fileId)
		.map((made) => ({
			anchor: made.now,
			item: {
				kind: "comment",
				key: made.comment.id,
				comment: made.comment,
				where: whereOf(made.now ?? made.comment.anchor),
				earlier: made,
			} satisfies Note,
		})),
);

const notes = computed(() => {
	if (ready.value === undefined || change.value === undefined) {
		return undefined;
	}
	const placed = earlierNotes.value.flatMap(({ anchor, item }) =>
		anchor ? [{ anchor, item }] : [],
	);
	const outdated: Array<TopNote<Note>> = earlierNotes.value.flatMap(({ anchor, item }) =>
		anchor ? [] : [{ item }],
	);
	const { top, below } = placeNotes<Note>(ready.value, change.value, [
		...evidenceNotes.value,
		...placed,
		...commentNotes.value,
	]);
	// Its line number here is some other code's, so an outdated one is never placed by it.
	return { top: [...top, ...outdated], below };
});
/** The notes below each line that has some, by the line's index, in the lines' order. */
const notesAt = computed(() => {
	const { below } = notes.value ?? { below: new Map<string, Array<Note>>() };
	const all = new Map<number, Array<Note>>();
	const noted = [...below.keys()].flatMap((name) => indexes.value.get(name) ?? []);
	for (const index of noted.sort((a, b) => a - b)) {
		const names = lines.value[index]?.names ?? [];
		all.set(
			index,
			names.flatMap((name) => below.get(name) ?? []),
		);
	}
	return all;
});

/** The one open editor, by its line's name. */
const wholeFile = "file";
const editing = ref<string>();
const nameOf = ({ target }: Anchor): string =>
	target.kind === "file" ? wholeFile : lineName({ side: target.side, number: target.startLine });
/** The saved text of each draft on this file, by its line's name. */
const savedDrafts = computed(
	() =>
		new Map(drafts.filter(({ anchor }) => onFile(anchor)).map((d) => [nameOf(d.anchor), d.body])),
);
/** What was last written in each place that has something, saved or not. */
const written = computed(
	() =>
		new Map(
			[
				...savedDrafts.value,
				...unsaved
					.filter(({ fileId }) => fileId === file.fileId)
					.map(({ line, body }) => [line ? lineName(line) : wholeFile, body] as const),
			].filter(([, body]) => body.trim() !== ""),
		),
);
const placeName = ({ side, number }: FileLine): string =>
	side === "old" ? `removed line ${number}` : `line ${number}`;
const commentLabel = (name: string, where: string): string =>
	`${written.value.has(name) ? "Continue your draft" : "Comment"} on ${where}`;

const section = useTemplateRef("section");
useMeasuredHeight(useTemplateRef("head"), "--diff-head");
const opener = (name: string) =>
	section.value?.querySelector<HTMLElement>(`[data-comment-on="${name}"]`);
/** The line whose editor is open. */
const editingIndex = computed(() => indexes.value.get(editing.value ?? wholeFile));

/** Gives the open editor's place, which every draft of it is saved with. */
let editingPlace: (() => Place) | undefined;
/** Asks for a place's anchor once, and again only after it couldn't be had. */
function askOnce(line?: FileLine): () => Place {
	const { fileId } = file;
	let asked: Promise<Anchor> | undefined;
	return () => {
		if (asked === undefined) {
			asked = anchorOf(line);
			// Who writes with it hears of the failure. This only lets the next write ask again.
			asked.catch(() => (asked = undefined));
		}
		return { fileId, line, anchor: asked };
	};
}
function edit(name: string, line?: FileLine): void {
	if (editing.value === name) {
		close();
		return;
	}
	editingPlace = askOnce(line);
	editingPlace();
	editing.value = name;
}
function close(): void {
	const name = editing.value;
	editing.value = undefined;
	if (name !== undefined) {
		opener(name)?.focus();
	}
}
function draft(body: string): void {
	if (editingPlace !== undefined) {
		void keepDraft(editingPlace(), body);
	}
}
/** Whether a comment is on its way, since a second press would add it twice. */
let isAdding = false;
/** Adds the comment. Its editor closes only once it's saved, so what was typed is never lost. */
async function add(body: string): Promise<void> {
	const name = editing.value;
	if (editingPlace === undefined || isAdding) {
		return;
	}
	isAdding = true;
	try {
		if ((await addComment(editingPlace(), body)) && editing.value === name) {
			close();
		}
	} finally {
		isAdding = false;
	}
}
function remove(comment: Comment): void {
	removed.value = comment;
	emit("remove", comment);
}

/** A line the address names alone, once its file says it has one. */
const lineAnchor = shallowRef<Anchor>();
const lineError = ref<string>();
watch(
	[() => selected.line, ready],
	async ([line]) => {
		lineAnchor.value = undefined;
		lineError.value = undefined;
		if (line === undefined || lines.value.length === 0) {
			return;
		}
		const found = await anchorOf(line).then(
			(anchor) => ({ anchor, message: undefined }),
			(error) => ({
				anchor: undefined,
				message: error instanceof Error ? error.message : String(error),
			}),
		);
		if (selected.line === line) {
			lineAnchor.value = found.anchor;
			lineError.value = found.message;
		}
	},
	{ immediate: true },
);

/**
 * The open review step's place, when that's on another revision. The address then has no line and
 * no anchor to say so. Only Plan opens a step: another view keeps its path and opens a file.
 */
const stepElsewhere = computed(() => {
	const file = change.value;
	const isStep = selected.view === "plan" && !selected.line && !selected.anchor;
	return file && isStep
		? selected.path?.stops.find(
				({ fileId, anchor }) => fileId === file.fileId && isOnOtherRevision(file, anchor),
			)?.anchor
		: undefined;
});

/** The place a link last led to. The address holds the first line of it alone. */
const followed = shallowRef<Anchor>();
/** What the address selects in this file: a line, the evidence's, a statement's or a step's. */
const cited = computed(() => {
	if (lineAnchor.value !== undefined) {
		const isFollowed = followed.value && isSamePlace(followed.value, lineAnchor.value);
		return isFollowed ? followed.value : lineAnchor.value;
	}
	const id = selected.anchor?.id;
	const record =
		review.evidence.find((evidence) => evidence.id === id) ??
		review.behaviorChanges.find((behavior) => behavior.id === id);
	return record?.anchors.find(onFile) ?? stepElsewhere.value;
});
const citedLines = computed(() => {
	if (change.value === undefined) {
		// It has no diff to be in. Its lines show in the block, and as a whole it's just open.
		return cited.value?.target.kind === "file" ? {} : undefined;
	}
	return cited.value === undefined || ready.value === undefined
		? undefined
		: linesAt(ready.value, change.value, cited.value);
});
/** What the address selects, as lines of a revision that the review has. */
const citedRange = computed((): LineRange | undefined => {
	const { line } = selected;
	if (line === undefined || (change.value !== undefined && lines.value.length > 0)) {
		return cited.value && linesOn(cited.value, review.manifest);
	}
	// The block itself says whether a file that shows no lines has this one.
	const place = followed.value?.target;
	const isFollowed =
		place?.kind === "lines" && place.side === line.side && place.startLine === line.number;
	return isFollowed ? place : { side: line.side, startLine: line.number, endLine: line.number };
});
/** The cited lines to show in a block of their own, since the diff doesn't have them all. */
const blockRange = computed(() => {
	const range = citedRange.value;
	if (range === undefined || (change.value !== undefined && ready.value === undefined)) {
		return undefined;
	}
	const { side, startLine, endLine } = range;
	const inDiff = lines.value.filter(({ oldNumber, newNumber }) => {
		const number = side === "old" ? oldNumber : newNumber;
		return number !== undefined && number >= startLine && number <= endLine;
	});
	return inDiff.length === endLine - startLine + 1 ? undefined : range;
});
const blockKey = computed(() => {
	const range = blockRange.value;
	return range && [range.side, range.startLine, range.endLine].join(" ");
});
/** The block whose lines are on the page. */
const shownBlock = ref<string>();
/** The file's path on the side that the block shows. */
const blockPath = computed(
	() => change.value?.[blockRange.value?.side === "old" ? "oldPath" : "newPath"] ?? file.path,
);
/** Why the selected place has no line here. Evidence says so itself. */
const citedMessage = computed(() => {
	const place = citedLines.value;
	const isEvidence = review.evidence.some(({ id }) => id === selected.anchor?.id);
	return place === undefined || "last" in place || isEvidence ? undefined : place.message;
});
function isCited({ oldNumber, newNumber }: CodeLine): boolean {
	const place = citedLines.value;
	if (place === undefined || !("last" in place)) {
		return false;
	}
	const { first, last } = place;
	const number = first.side === "old" ? oldNumber : newNumber;
	return number !== undefined && number >= first.number && number <= last.number;
}

/** The one line in the Tab order. The arrow keys go to the others. */
const active = ref<string>();
const activeIndex = computed(() => {
	const { from, to } = rows.span.value;
	const index = indexes.value.get(active.value ?? "");
	if (index !== undefined && index >= from && index < to) {
		return index;
	}
	const change = lines.value.slice(from, to).findIndex(({ kind }) => kind !== "context");
	return from + Math.max(0, change);
});

const openEditor = computed(() => (editingIndex.value === undefined ? [] : [editingIndex.value]));
const body = useTemplateRef("body");
const selectionEnds = useLineSelection(body, () => lines.value);
/** How many characters fit in a line, which tells how far a longer one wraps. */
const columns = ref(80);
function measureColumns(): void {
	const cell = body.value?.querySelector(".code-text");
	const pen = document.createElement("canvas").getContext("2d");
	if (cell && pen) {
		pen.font = getComputedStyle(cell).font;
		const fit = cell.getBoundingClientRect().width / pen.measureText("0").width;
		columns.value = Math.max(1, Math.floor(fit));
	}
}
/** About how many lines the frame of a note takes, and an open editor. */
const NOTE_LINES = 2;
const EDITOR_LINES = 8;
function linesOfNote(note: Note): number {
	const { length } = note.kind === "evidence" ? note.evidence.summary : note.comment.body;
	return NOTE_LINES + Math.ceil(length / columns.value);
}
const rows = useWindowedRows(body, {
	rows: () => lines.value,
	weightOf: (index) => {
		const length = lines.value[index]?.text.length ?? 0;
		const below = notesAt.value.get(index) ?? [];
		return (
			Math.max(1, Math.ceil(length / columns.value)) +
			(skipped.value.has(index) ? 1 : 0) +
			(editingIndex.value === index ? EDITOR_LINES : 0) +
			below.reduce((sum, note) => sum + linesOfNote(note), 0)
		);
	},
	kept: () => [activeIndex.value, ...selectionEnds.value, ...openEditor.value],
	// A finding with no other place has nothing in it for Tab.
	stops: () =>
		[
			activeIndex.value,
			...openEditor.value,
			...[...notesAt.value].flatMap(([index, all]) =>
				all.some((note) =>
					note.kind === "comment" ? note.earlier === undefined : note.others.length > 0,
				)
					? [index]
					: [],
			),
		].sort((a, b) => a - b),
	resized: measureColumns,
});
const { isLong, isTooTall, span } = rows;
/** What's on the page, with the line of each item that isn't a gap. */
const shown = computed(() =>
	rows.items.value.map(({ index, gap }) => ({
		index,
		gap,
		line: gap === undefined ? lines.value[index] : undefined,
	})),
);
/** Each line's row in the whole table, which has its header, its notes and the skipped lines too. */
const rowNumbers = computed(() => {
	let next = 2;
	return lines.value.map((_, index) => {
		const number = next + (skipped.value.has(index) ? 1 : 0);
		next =
			number + 1 + (notesAt.value.get(index)?.length ?? 0) + (editingIndex.value === index ? 1 : 0);
		return number;
	});
});
const rowCount = computed(() => {
	const last = lines.value.length - 1;
	const below = (notesAt.value.get(last)?.length ?? 0) + (editingIndex.value === last ? 1 : 0);
	return (rowNumbers.value[last] ?? 1) + below;
});
/** The digits of the highest line number, which keep the columns as wide for the lines not drawn. */
const digits = computed(() => {
	const highest = Math.max(
		lines.value.findLast(({ oldNumber }) => oldNumber !== undefined)?.oldNumber ?? 0,
		lines.value.findLast(({ newNumber }) => newNumber !== undefined)?.newNumber ?? 0,
	);
	return String(highest).length;
});
function step(event: KeyboardEvent, index: number): void {
	const next = rowAfterKey(event, index, lines.value.length);
	if (next !== undefined) {
		event.preventDefault();
		const part = readOnly.value ? "[data-line]" : " .code-comment";
		void rows.reach(next, part, (target) => target.focus());
	}
}
/** The line that a search went to last, while it has the text that is searched for. */
const foundIndex = ref<number>();
function showFound(index: number): void {
	const line = lines.value[index];
	if (line !== undefined) {
		// Tab goes on from the line.
		active.value = lineName(line.at);
		void rows.reach(index, "[data-line]", (row) => row.scrollIntoView({ block: "center" }));
	}
}
// Another page closes the editor of a line it doesn't have. What was typed is saved as a draft.
watch(span, ({ from, to }) => {
	const index = editingIndex.value;
	if (index !== undefined && (index < from || index >= to)) {
		editing.value = undefined;
	}
});

/** Whether the next place shown takes the focus, since the reviewer went to it from here. */
let takesFocus = false;
/** Brings what the address selects into view. A place with no line shows from the top. */
async function reveal(): Promise<void> {
	await nextTick();
	if (blockKey.value !== undefined && blockKey.value !== shownBlock.value) {
		// The block calls this again once it has its lines.
		return;
	}
	if (takesFocus && selected.line === undefined && selected.anchor === undefined) {
		// What's on no line of the diff is above its first one.
		section.value?.scrollIntoView({ block: "start" });
		section.value?.focus({ preventScroll: true });
		takesFocus = false;
		return;
	}
	const citedIndex = lines.value.findIndex(isCited);
	if (citedIndex !== -1) {
		await rows.reach(citedIndex, "[data-line]", () => {});
	}
	const find = (selector: string) => section.value?.querySelector<HTMLElement>(selector);
	const inBlock = find(".cited-lines tr[aria-current], .cited-lines .cited-reason");
	const target =
		inBlock ?? find("tr[data-cited]") ?? find(".evidence-note[aria-current], .cited-message");
	/** What's said of the place above its block, so both show from there. */
	const above = inBlock && find(".diff-notes .evidence-note[aria-current], .cited-message");
	if (above) {
		above.scrollIntoView({ block: "start" });
	} else {
		target?.scrollIntoView({ block: "center" });
	}
	// The page puts the focus on `main` when a link from another tab led here.
	const isArriving = document.activeElement === section.value?.closest("main");
	if ((takesFocus || isArriving) && target) {
		takesFocus = false;
		// Other notes can be between the two, and then the focus goes on to the lines.
		target.focus({ preventScroll: !above });
	} else if (takesFocus) {
		// A statement can cite the whole file, which is no line of it.
		takesFocus = false;
		section.value?.scrollIntoView({ block: "start" });
		section.value?.focus({ preventScroll: true });
	}
}
function onBlockShown(): void {
	shownBlock.value = blockKey.value;
	void reveal();
}
watch(
	[citedLines, lineError],
	([place, error]) => {
		// Tab goes on from the line, to the button that comments on it.
		const line = lines.value.find(isCited);
		if (line !== undefined) {
			active.value = lineName(line.at);
		}
		if (place !== undefined || error !== undefined) {
			void reveal();
		}
	},
	{ immediate: true },
);
defineExpose({
	/** Goes to the place a link leads to, once the address selects it, with the focus. */
	land(anchor: Anchor): void {
		followed.value = anchor;
		takesFocus = true;
		const isAnywhere = selected.line === undefined && selected.anchor === undefined;
		const isBlockShown = blockKey.value !== undefined && blockKey.value === shownBlock.value;
		if (citedLines.value !== undefined || isBlockShown || isAnywhere) {
			void reveal();
		}
	},
});
</script>

<template>
	<section ref="section" class="diff" tabindex="-1" aria-labelledby="code-diff-title">
		<header ref="head" class="diff-head">
			<h3 id="code-diff-title">Code diff</h3>
			<p class="diff-path" :title="file.path">
				<bdi>{{ file.path }}</bdi>
			</p>
			<p v-if="change?.changedLines" class="diff-totals">
				<span class="is-added">+{{ change.changedLines.added }}</span>
				{{ " " }}
				<span class="is-removed">−{{ change.changedLines.removed }}</span>
			</p>
			<div v-if="change" class="diff-tools">
				<SyncStatus v-if="markStanding" :standing="markStanding" />
				<template v-if="!readOnly">
					<UiButton
						:data-comment-on="wholeFile"
						:label="commentLabel(wholeFile, 'this file')"
						:title="commentLabel(wholeFile, 'this file')"
						variant="quiet"
						icon-only
						:aria-expanded="editing === wholeFile"
						@click="edit(wholeFile)"
					>
						<template #icon>
							<MessageSquareText v-if="written.has(wholeFile)" class="has-draft" :size="16" />
							<MessageSquarePlus v-else :size="16" />
						</template>
					</UiButton>
					<!-- The box says whether it's on, since the word alone reads as done. -->
					<UiButton label="Reviewed" :pressed="isMarked" @click="emit('toggle')">
						<template #icon
							><component :is="isMarked ? SquareCheck : Square" :size="16"
						/></template>
					</UiButton>
				</template>
				<p v-else-if="isMarked" class="diff-reviewed">
					<SquareCheck :size="16" aria-hidden="true" />
					Reviewed
				</p>
			</div>
			<div v-if="isLong" class="diff-long">
				<FindInDiff
					:lines="lines"
					:first-in-view="rows.firstInView"
					@find="showFound"
					@mark="foundIndex = $event"
				/>
				<ListPages
					name="the diff"
					rows="Lines"
					:span="span"
					:count="lines.length"
					:is-too-tall="isTooTall"
					@turn="rows.turnTo"
				/>
			</div>
		</header>
		<p v-if="reopened" class="diff-message diff-reopened">{{ reopenedText(reopened) }}</p>
		<p v-if="unanalyzedNote" class="diff-message">{{ unanalyzedNote }}</p>

		<p v-if="review.withheld?.has(file.fileId)" class="diff-message">
			This file's name is restricted. It was withheld before the report was sent.
		</p>

		<div v-if="change === undefined" class="diff-message">
			<p>This file isn't changed here.</p>
			<CitedLines
				v-if="blockRange"
				:key="blockKey"
				:path="blockPath"
				:range="blockRange"
				:load="linesOf"
				@shown="onBlockShown"
			/>
		</div>
		<p v-else-if="patch.status === 'restricted'" class="diff-message">
			This diff is restricted. GitHub doesn't let your account read this file.
		</p>
		<div v-else-if="patch.status === 'failed'" class="diff-message" role="alert">
			<p>This diff couldn't be loaded.</p>
			<UiButton label="Try again" @click="emit('retry')" />
		</div>
		<p v-else-if="patch.status === 'loading'" class="diff-message">Loading the diff…</p>
		<template v-else>
			<p v-if="change.status === 'removed'" class="diff-message">This file was deleted.</p>
			<p v-if="message" class="diff-message">{{ message }}</p>
			<dl v-if="change.oldPath !== null && change.newPath !== null" class="diff-moves">
				<template v-if="change.oldPath !== change.newPath">
					<dt>Moved from</dt>
					<dd>{{ change.oldPath }}</dd>
				</template>
				<template v-if="change.oldMode !== change.newMode">
					<dt>Mode</dt>
					<dd>{{ change.oldMode }} to {{ change.newMode }}</dd>
				</template>
			</dl>
			<p v-if="lineError" class="diff-message cited-message" role="status" tabindex="-1">
				{{ lineError }}
			</p>
			<p v-else-if="citedMessage" class="diff-message cited-message" role="status" tabindex="-1">
				{{ citedMessage }}
			</p>
			<div v-if="notes && (notes.top.length > 0 || editing === wholeFile)" class="diff-notes">
				<template v-for="{ item, message: why } in notes.top" :key="item.key">
					<EvidenceNote
						v-if="item.kind === 'evidence'"
						tabindex="-1"
						:evidence="item.evidence"
						:others="item.others"
						:message="why"
						:is-selected="selected.anchor?.id === item.evidence.id"
						@follow="emit('follow', $event)"
					/>
					<CommentNote
						v-else
						:comment="item.comment"
						:where="item.where"
						:message="why"
						:is-removed="!item.earlier && isRemoved(item.comment)"
						:is-read-only="readOnly"
						:standing="item.earlier ? undefined : sync.ofComment(item.comment.id)"
						:earlier="item.earlier"
						@remove="remove(item.comment)"
						@restore="emit('restore', item.comment)"
					/>
				</template>
				<CommentEditor
					v-if="editing === wholeFile"
					where="this file"
					:draft="written.get(wholeFile) ?? ''"
					:saved="savedDrafts.get(wholeFile) ?? ''"
					:is-saved="isSaved"
					:saved-where="savedWhere"
					@input="draft"
					@add="add"
					@close="close"
				/>
			</div>
			<CitedLines
				v-if="blockRange"
				:key="blockKey"
				:path="blockPath"
				:range="blockRange"
				:load="linesOf"
				@shown="onBlockShown"
			/>
			<table
				v-if="lines.length > 0"
				class="code"
				:class="{ 'is-windowed': isLong }"
				:style="isLong ? { '--digits': digits } : undefined"
				:aria-rowcount="rowCount"
			>
				<caption class="visually-hidden">
					Changed lines of
					{{ file.path
					}}.
					{{ readOnly ? "The" : "In the first column, the" }}
					arrow keys go from line to line.
				</caption>
				<thead class="visually-hidden">
					<tr aria-rowindex="1">
						<th v-if="!readOnly" scope="col">Comment</th>
						<td v-else />
						<th scope="col">Old line</th>
						<th scope="col">New line</th>
						<th scope="col">Change</th>
						<th scope="col">Code</th>
					</tr>
				</thead>
				<tbody ref="body">
					<template
						v-for="{ index, gap, line } in shown"
						:key="line === undefined ? `gap ${index}` : lineName(line.at)"
					>
						<tr v-if="line === undefined" :data-at="index" data-gap aria-hidden="true">
							<td colspan="5" :style="{ blockSize: `${gap}px` }" />
						</tr>
						<template v-else>
							<tr
								v-if="skipped.has(index)"
								class="code-skipped"
								:data-at="index"
								:aria-rowindex="(rowNumbers[index] ?? 0) - 1"
							>
								<td colspan="5">
									{{ skipped.get(index) }} unchanged
									{{ skipped.get(index) === 1 ? "line" : "lines" }}
								</td>
							</tr>
							<tr
								:class="`is-${line.kind}`"
								:data-at="index"
								:data-line="line.names.join(' ')"
								:data-found="index === foundIndex ? '' : undefined"
								:aria-rowindex="rowNumbers[index]"
								:data-cited="isCited(line) ? '' : undefined"
								:aria-current="isCited(line) ? 'true' : undefined"
								:tabindex="readOnly && index === activeIndex ? 0 : -1"
								v-on="
									readOnly
										? {
												focus: () => (active = lineName(line.at)),
												keydown: (event: KeyboardEvent) => step(event, index),
											}
										: {}
								"
							>
								<td>
									<button
										v-if="!readOnly"
										type="button"
										class="code-comment"
										:data-comment-on="lineName(line.at)"
										:tabindex="index === activeIndex ? 0 : -1"
										:aria-label="commentLabel(lineName(line.at), placeName(line.at))"
										:aria-expanded="editing === lineName(line.at)"
										@focus="active = lineName(line.at)"
										@click="edit(lineName(line.at), line.at)"
										@keydown="step($event, index)"
									>
										<MessageSquareText
											v-if="written.has(lineName(line.at))"
											class="has-draft"
											:size="14"
											aria-hidden="true"
										/>
										<MessageSquarePlus v-else :size="14" aria-hidden="true" />
									</button>
								</td>
								<td class="code-number">{{ line.oldNumber }}</td>
								<td class="code-number">{{ line.newNumber }}</td>
								<td class="code-sign">{{ line.sign }}</td>
								<td class="code-text">
									<code>{{ line.text }}</code>
									<small v-if="line.ending">{{ line.ending }}</small>
								</td>
							</tr>
							<tr
								v-for="(note, below) in notesAt.get(index)"
								:key="note.key"
								class="code-note"
								:data-at="index"
								:aria-rowindex="(rowNumbers[index] ?? 0) + 1 + below"
							>
								<td colspan="5">
									<EvidenceNote
										v-if="note.kind === 'evidence'"
										:evidence="note.evidence"
										:others="note.others"
										:is-selected="selected.anchor?.id === note.evidence.id"
										@follow="emit('follow', $event)"
									/>
									<CommentNote
										v-else
										:comment="note.comment"
										:where="note.where"
										:is-removed="!note.earlier && isRemoved(note.comment)"
										:is-read-only="readOnly"
										:standing="note.earlier ? undefined : sync.ofComment(note.comment.id)"
										:earlier="note.earlier"
										@remove="remove(note.comment)"
										@restore="emit('restore', note.comment)"
									/>
								</td>
							</tr>
							<tr
								v-if="editing === lineName(line.at)"
								class="code-note"
								:data-at="index"
								:aria-rowindex="(rowNumbers[index] ?? 0) + 1 + (notesAt.get(index)?.length ?? 0)"
							>
								<td colspan="5">
									<CommentEditor
										:where="placeName(line.at)"
										:draft="written.get(lineName(line.at)) ?? ''"
										:saved="savedDrafts.get(lineName(line.at)) ?? ''"
										:is-saved="isSaved"
										:saved-where="savedWhere"
										@input="draft"
										@add="add"
										@close="close"
									/>
								</td>
							</tr>
						</template>
					</template>
				</tbody>
			</table>
		</template>
	</section>
</template>

<style>
/* A long path keeps its end, which is the file's name. */
.diff-path {
	flex: 1 1 8rem;
	min-inline-size: 0;
	color: var(--ui--base--muted);
	direction: rtl;
	text-align: end;
	white-space: nowrap;
	text-overflow: ellipsis;
	overflow: hidden;
}

.diff-totals {
	font-family: var(--ui--typography--mono);
	font-size: var(--ui--typography--small);
	white-space: nowrap;
}

.diff-totals > .is-added {
	color: var(--ui--added--text);
}

.diff-totals > .is-removed {
	color: var(--ui--removed--text);
}

.diff-tools {
	display: flex;
	flex-wrap: wrap;
	justify-content: flex-end;
	gap: var(--ui--spacing--sm);
	margin-inline-start: auto;
}

/* It sticks with the diff's header, so a search or a page can go on from anywhere in the lines. */
.diff-long {
	display: flex;
	flex: 1 0 100%;
	flex-wrap: wrap;
	align-items: center;
	gap: var(--ui--spacing--xs) var(--ui--spacing--md);
	min-inline-size: 0;
	padding-block: var(--ui--spacing--xs);
}

/* Large text makes it too tall to stay. */
@container reading (max-inline-size: 18rem) {
	.diff-head:has(> .diff-long) {
		position: static;
	}
}

.diff-reviewed {
	display: inline-flex;
	align-items: center;
	gap: var(--ui--spacing--xs);
	color: var(--ui--base--muted);
}

.diff-moves {
	display: grid;
	grid-template-columns: max-content minmax(0, 1fr);
	gap: 0 var(--ui--spacing--md);
	padding: 0 var(--ui--spacing--md);
}

.diff-moves:not(:empty) {
	padding-block: var(--ui--spacing--sm);
}

.diff-moves > dt {
	color: var(--ui--base--muted);
}

.diff-notes {
	display: grid;
	gap: var(--ui--spacing--sm);
	padding: var(--ui--spacing--md);
}

.has-draft {
	color: var(--ui--focus--ring);
}

.code {
	inline-size: 100%;
	border-collapse: collapse;
	font-family: var(--ui--typography--mono);
	font-size: var(--ui--typography--small);
	line-height: 1.5rem;
	tab-size: 2;
}

.code td {
	padding: 0;
	vertical-align: top;
}

.code td:first-child:not([colspan]) {
	inline-size: 1.75rem;
}

.code .code-number {
	inline-size: 1px;
	padding-inline: var(--ui--spacing--xs);
	color: var(--ui--base--muted);
	text-align: end;
	white-space: nowrap;
	overflow-wrap: normal;
	user-select: none;
}

/* The rows' own code keeps the place, and two corrections would add up. */
.code.is-windowed {
	overflow-anchor: none;
}

/* A column takes its width from the rows it has, and would change it as others come. */
.code.is-windowed .code-number {
	inline-size: calc(var(--digits) * 1ch + 2 * var(--ui--spacing--xs));
}

.code .code-sign {
	inline-size: 1.25rem;
	text-align: center;
	user-select: none;
}

.code-text {
	white-space: pre-wrap;
	overflow-wrap: anywhere;
}

.code-text > code {
	font: inherit;
}

.code-text > small {
	margin-inline-start: var(--ui--spacing--sm);
	color: var(--ui--base--text);
	font-style: italic;
}

.code tr.is-added {
	background: var(--ui--added--surface);
}

.code tr.is-removed {
	background: var(--ui--removed--surface);
}

.code tr.is-added > :is(.code-sign, .code-text) {
	color: var(--ui--added--text);
}

.code tr.is-removed > :is(.code-sign, .code-text) {
	color: var(--ui--removed--text);
}

.code tr:is(.is-added, .is-removed) > .code-number {
	color: var(--ui--base--text);
}

.code tr[data-cited] {
	box-shadow: inset 3px 0 0 var(--ui--severity--warning);
}

.code tr[data-found] {
	outline: 2px solid var(--ui--focus--ring);
	outline-offset: -2px;
}

.code-skipped > td {
	padding-inline: var(--ui--spacing--md);
	border-block: 1px solid var(--ui--base--line);
	color: var(--ui--base--muted);
	font-family: var(--ui--typography--family);
}

.code-note > td {
	padding: var(--ui--spacing--sm) var(--ui--spacing--md);
	background: var(--ui--base--page);
	font-family: var(--ui--typography--family);
	font-size: var(--ui--typography--body);
	line-height: 1.5;
}

.code-comment {
	display: grid;
	place-items: center;
	inline-size: 1.75rem;
	block-size: 1.5rem;
	padding: 0;
	border: 0;
	background: none;
	color: var(--ui--base--muted);
	cursor: pointer;
}

/* It shows for the line under the pointer or with focus, and for a line with a draft. */
@media (hover: hover) {
	.code-comment:not(:focus-visible, [aria-expanded="true"]) > svg:not(.has-draft) {
		opacity: 0;
	}

	.code tr:hover > td > .code-comment > svg {
		opacity: 1;
	}
}

.code-comment:hover {
	color: var(--ui--base--text);
}
</style>
