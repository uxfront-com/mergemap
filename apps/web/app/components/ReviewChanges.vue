<script setup lang="ts">
import { PanelLeft } from "@lucide/vue";
import type { Pattern } from "@mergemap/contracts";
import type { LineRange } from "@mergemap/review";
import type { TerrainPoint, View as MapView } from "@mergemap/terrain";
import { UiButton } from "@mergemap/ui";
import {
	computed,
	nextTick,
	onBeforeUnmount,
	onMounted,
	ref,
	shallowRef,
	useTemplateRef,
	watch,
} from "vue";

import type { FileLine, Selection } from "../review/address";
import { canMarkGroups, isSinceOpen } from "../review/comparisons";
import { groupNames } from "../review/group-names";
import { groupNow, previewGroup, representativeOf } from "../review/groups";
import type { GroupPreview } from "../review/groups";
import { mapSelection } from "../review/map-selection";
import { reviewNames } from "../review/map-text";
import { isFiltering, orderOf, upcoming } from "../review/navigator";
import type { Filter } from "../review/navigator";
import { isReadOnly, openedIn } from "../review/opened";
import type { CitedPlace } from "../review/places";
import type { Review } from "../review/provider";
import { isFinished, openingOf, placeOf, progressOf, stepAt } from "../review/routes";
import type { StepPlace } from "../review/routes";
import type { Selected } from "../review/selection";
import { counted, finishedText, stepText } from "../review/words";
import { usePatchStore } from "../stores/patch";
import { useReviewProvider, useReviewStore } from "../stores/review";
import { useSelectionStore } from "../stores/selection";
import { useSyncStore } from "../stores/sync";
import { useWorkStore } from "../stores/work";
import BehaviorDiff from "./BehaviorDiff.vue";
import CodeDiff from "./CodeDiff.vue";
import GroupDialog from "./GroupDialog.vue";
import ImpactMap from "./ImpactMap.vue";
import { useMeasuredHeight } from "./measured-height";
import PatternReader from "./PatternReader.vue";
import ReviewNavigator from "./ReviewNavigator.vue";
import RouteSteps from "./RouteSteps.vue";
import RouteStop from "./RouteStop.vue";
import SyncStatus from "./SyncStatus.vue";

const { review, selected, decided, decideAgain } = defineProps<{
	/** One snapshot for as long as this is mounted, so the page keys it by its ID. */
	review: Review;
	selected: Selected;
	/** The saved decision in words, with its revision. */
	decided?: string;
	/** The decision on an earlier commit, which has to be made again. */
	decideAgain?: string;
}>();
const emit = defineEmits<{ finish: [] }>();
const mapView = defineModel<MapView>("mapView");
const filter = defineModel<Filter>("filter", { required: true });

const provider = useReviewProvider();
const reviews = useReviewStore();
const selection = useSelectionStore();
const work = useWorkStore();
const patches = usePatchStore();
const sync = useSyncStore();
const decisionStanding = computed(() => sync.ofDecision(decided !== undefined));

const { files } = review.manifest;
const names = reviewNames(review);
const patternNames = groupNames(review.patterns);
const readOnly = isReadOnly(review);
const changedLines = Object.fromEntries(
	files.flatMap(({ fileId, changedLines: lines }) =>
		lines === undefined ? [] : [[fileId, lines.added + lines.removed]],
	),
);

const file = computed(() => selected.file);
const fileId = computed(() => selected.file?.fileId);
const isChanged = computed(() => files.some((changed) => changed.fileId === fileId.value));

/** What the last action did, for the bar and for a screen reader. */
const message = ref("");

const reader = useTemplateRef("reader");
const code = useTemplateRef("code");
const navigator = useTemplateRef("navigator");
const columns = useTemplateRef("columns");
useMeasuredHeight(useTemplateRef("bar"), "--bar-height");
/** On a narrow page the navigator and the reader take turns. A wide one always shows both. */
const isNavigatorOpen = ref(fileId.value === undefined);

const view = computed(() => selected.view);
/** The route that the reviewer follows, which only Plan shows. */
const route = computed(() => (view.value === "plan" ? selected.path : undefined));
const step = computed(() => route.value && stepAt(route.value, fileId.value, selected.line));
/** Worked out once for each view, since it takes a while on thousands of files. */
const order = computed(() => orderOf(view.value, review, route.value?.id));
/** The files of the open step's route. */
const onRoute = computed(
	() =>
		new Set(step.value === undefined ? [] : route.value?.stops.map(({ fileId: stopAt }) => stopAt)),
);
/** The unreviewed files in the order that `Mark & next` opens them. */
const following = () => upcoming(order.value, work.marked, fileId.value, onRoute.value);

/** The open group, which the reader shows while no file is open. */
const group = computed(() =>
	view.value === "patterns" && file.value === undefined ? selected.pattern : undefined,
);
const representative = computed(() => group.value && representativeOf(group.value, files));
/** What the reader shows. Another one starts from its top. */
const readingOf = computed(() => fileId.value ?? group.value?.id);

function loadPatch(): void {
	if (fileId.value !== undefined && isChanged.value) {
		void patches.open(review, fileId.value, following());
	} else if (representative.value !== undefined) {
		void patches.open(review, representative.value.fileId);
	} else {
		patches.leave();
	}
}
// Not before, so the counts and the list are on the page when the first diff is asked for.
onMounted(loadPatch);
onBeforeUnmount(patches.leave);
/** Scrolls a page that's past the start of the columns back to it. A wide page never is. */
function showStart(): void {
	const element = columns.value;
	if (element !== null) {
		const covered = Number.parseFloat(getComputedStyle(element).scrollMarginBlockStart);
		if (element.getBoundingClientRect().top < covered) {
			element.scrollIntoView({ block: "start", behavior: "instant" });
		}
	}
}
// Only another file or group loads a diff. Another scope or view leaves the open one as it is.
watch(readingOf, async (_, before) => {
	loadPatch();
	reader.value?.scrollTo({ top: 0 });
	if (isNavigatorOpen.value && fileId.value === undefined) {
		// A narrow page stays at the group that was chosen from the list.
		readingAt = undefined;
	} else if (before !== undefined) {
		await nextTick();
		showStart();
	}
});

/** Where a narrow page was when the navigator took the reader's place. */
let readingAt: number | undefined;
async function showNavigator(): Promise<void> {
	if (!isNavigatorOpen.value) {
		readingAt = window.scrollY;
		isNavigatorOpen.value = true;
		await nextTick();
		showStart();
	}
}
async function hideNavigator(): Promise<void> {
	isNavigatorOpen.value = false;
	await nextTick();
	if (readingAt !== undefined) {
		window.scrollTo({ top: readingAt, behavior: "instant" });
		readingAt = undefined;
	}
}
/** Goes to the reader, where it takes the navigator's place. */
async function showReader(): Promise<void> {
	await hideNavigator();
	if (navigator.value?.offsetParent === null) {
		reader.value?.focus({ preventScroll: true });
	}
}
/** Goes to the reader from a link above it, and brings it into view on a page that scrolls. */
async function land(): Promise<void> {
	await showReader();
	columns.value?.scrollIntoView({ block: "start", behavior: "instant" });
}
async function open(change: Partial<Selection>): Promise<void> {
	hasStepped.value = false;
	message.value = "";
	if (change.fileId !== undefined) {
		// First, since a diff can only show its place where the reader shows.
		await showReader();
	}
	await selection.select({ ...change, ...(change.view === "plan" && stepOnReturn()) });
}
/** Goes to the open group, in place of a file of it that is open. */
async function readGroup(): Promise<void> {
	if (fileId.value !== undefined) {
		await selection.select({ fileId: undefined, line: undefined, anchorId: undefined });
	}
	await showReader();
	showStart();
}
/** Where the open file's step is when Plan opens again. A line that was opened since stays. */
function stepOnReturn(): StepPlace | undefined {
	const { path, line, anchor } = selected;
	const stop = path?.stops.find((candidate) => candidate.fileId === fileId.value);
	return path && stop && !line && !anchor ? placeOf(files, path, stop) : undefined;
}
/** Whether the bar's steps were the last to open a file. */
const hasStepped = ref(false);
/** The step they went to, while no other message is there to say what happened. */
const stepped = computed(() =>
	hasStepped.value && !message.value && route.value && step.value !== undefined
		? `${stepText(step.value, route.value)}: ${names.get(fileId.value ?? "")}`
		: undefined,
);
/** Goes to a step from the bar, whose button keeps the focus. */
async function openStep(place: StepPlace): Promise<void> {
	message.value = "";
	hasStepped.value = true;
	await hideNavigator();
	await selection.select(place);
}
function openPoint(point: TerrainPoint): void {
	const opened = mapSelection(review.manifest, point, fileId.value);
	if (opened !== undefined) {
		void open(opened);
	}
}
/** Opens Tree, and goes to it: its button is in the navigator, which a narrow page may hide. */
async function openTree(): Promise<void> {
	await selection.select({ view: "tree" });
	await showNavigator();
	navigator.value?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
}
/** Follows a statement or a finding to its line, and takes the focus along. */
async function follow({ change, anchor }: CitedPlace): Promise<void> {
	await selection.select(change);
	await nextTick();
	code.value?.land(anchor);
}

const anchorOf = (line?: FileLine) => provider.anchor(review, fileId.value ?? "", line);
const linesOf = (range: LineRange) => provider.lines(review, fileId.value ?? "", range);

async function markAndGoOn(): Promise<void> {
	const marked = fileId.value;
	if (marked === undefined) {
		return;
	}
	const [next] = following();
	const followed = step.value === undefined ? undefined : route.value;
	if (!(await work.mark(marked))) {
		return;
	}
	const name = names.get(marked) ?? marked;
	if (next === undefined) {
		message.value = `${name} is reviewed. No unreviewed file is left.`;
		return;
	}
	const progress = followed && progressOf(files, followed, work.marked);
	await openNext(next);
	message.value = [
		`${name} is reviewed.`,
		...(progress && isFinished(progress) ? [finishedText(progress.outside)] : []),
		`${names.get(next) ?? next} is open.`,
	].join(" ");
}
async function openNext(next: string): Promise<void> {
	const { pathId, patternId } = selection.address.selection;
	await showReader();
	await selection.select(openingOf(view.value, review, next, { pathId, patternId }));
}
/** Its button goes away with the empty reader, so the focus goes to what took its place. */
async function start(): Promise<void> {
	const [first] = readOnly ? order.value : following();
	if (first !== undefined) {
		await openNext(first);
		reader.value?.focus({ preventScroll: true });
	}
}

const preview = shallowRef<GroupPreview>();
const isStale = ref(false);
/** Whether the open dialog's last try to mark wasn't saved. */
const isUnsaved = ref(false);
/** Whether a group is being marked or undone, since a second press would do it again. */
let isChangingGroup = false;
const previewNote = computed(() => {
	const marking = preview.value && canMarkGroups(review, preview.value.pattern, work);
	return marking?.isPossible ? marking.note : undefined;
});
function show(pattern: Pattern): void {
	isStale.value = false;
	isUnsaved.value = false;
	preview.value = previewGroup(pattern, work.marked);
}
/** A batch on its way to the service, and what to say once it's there. */
const sending = shallowRef<{ batchId: string; text: string; done: string }>();
function say(batchId: string, isSending: boolean, text: string, done: string): void {
	message.value = isSending ? text : done;
	sending.value = isSending ? { batchId, text, done } : undefined;
}
watch([sending, () => sync.items], () => {
	const now = sending.value;
	const state = now && sync.ofBatch(now.batchId, false)?.state;
	if (now === undefined || state === "pending") {
		return;
	}
	sending.value = undefined;
	// Another message may have taken its place. What failed is said at the group.
	if (message.value === now.text) {
		message.value = state === undefined ? now.done : "";
	}
});
/** Goes to a part of a group or, when the group is gone, to the filter that took it away. */
function focusGroup(pattern: string, part: string): void {
	const group = `[data-pattern="${CSS.escape(pattern)}"] ${part}`;
	const place =
		navigator.value?.querySelector<HTMLElement>(group) ??
		navigator.value?.querySelector<HTMLElement>(".nav-unreviewed");
	place?.focus();
}
/** Runs one change of a group's marks, unless another one still runs. */
async function changeGroup(change: () => Promise<void>): Promise<void> {
	if (isChangingGroup) {
		return;
	}
	isChangingGroup = true;
	try {
		await change();
	} finally {
		isChangingGroup = false;
	}
}
const confirmGroup = () =>
	changeGroup(async () => {
		const shownPreview = preview.value;
		if (shownPreview === undefined) {
			return;
		}
		isUnsaved.value = false;
		const result = await work.markGroup(shownPreview);
		if (!result?.ok) {
			isStale.value = result !== undefined;
			isUnsaved.value = result === undefined;
			return;
		}
		const { batchId, inserted, isSending } = result;
		const marks = counted(inserted.length, "mark");
		const done = `${filesText(inserted.length)} marked as reviewed.`;
		preview.value = undefined;
		say(batchId, isSending, `Sending ${marks} to Mergemap.`, done);
		// The button that opened the group is gone, and the one that takes it back is in its place.
		await nextTick();
		focusGroup(shownPreview.pattern.id, `[data-batch="${batchId}"]`);
	});
const undo = (batchId: string, pattern: string) =>
	changeGroup(async () => {
		const result = await work.undoGroup(batchId);
		if (result === undefined) {
			return;
		}
		if (!result.ok) {
			// The page says beside it where the review is now.
			message.value = "The marks stay, since the review has moved on.";
			return;
		}
		const { removed, isSending } = result;
		const done = `The marks of ${filesText(removed)} were removed.`;
		say(batchId, isSending, `Taking ${counted(removed, "mark")} off on Mergemap.`, done);
		await nextTick();
		focusGroup(pattern, ".nav-group-review");
	});
/**
 * Reads the review again and opens a group as it is now, or the list when it isn't there any more.
 *
 * @param itemId What failed on the group as it was. It goes, since nothing can send it.
 */
async function reopen(old?: Pattern, itemId?: string): Promise<void> {
	const before = review;
	const now = await reviews.openNewest();
	if (now === undefined) {
		return;
	}
	if (itemId !== undefined) {
		await sync.discard(itemId);
	}
	await selection.select({
		comparisonId: openedIn(now).comparisonId,
		since: undefined,
		areaId: undefined,
		fileId: undefined,
		line: undefined,
		anchorId: undefined,
		pathId: undefined,
		view: "patterns",
		patternId: old && groupNow(old, before, now)?.id,
	});
}
const filesText = (count: number): string => `${count} ${count === 1 ? "file" : "files"}`;

const reviewed = computed(() => files.filter((changed) => work.marked.has(changed.fileId)).length);
const isDone = computed(() => reviewed.value === files.length);

defineExpose({ land });
</script>

<template>
	<div class="review-changes" :data-navigator="isNavigatorOpen ? 'open' : undefined">
		<ImpactMap
			v-model:view="mapView"
			:manifest="review.manifest"
			:changed-lines="changedLines"
			:selected-file-id="fileId"
			:scope="selected.scope"
			@select="openPoint"
			@drawn="provider.reached('map')"
			@tree="openTree"
		/>
		<div ref="columns" class="review-columns">
			<div ref="navigator" class="review-navigator">
				<ReviewNavigator
					v-model:filter="filter"
					:review="review"
					:selected="selected"
					:marks="work.marks"
					:marked="work.marked"
					:marks-groups="work.marksGroups"
					:names="names"
					@select="open"
					@group="show"
					@undo="undo"
					@read="readGroup"
					@reopen="(itemId, pattern) => reopen(pattern, itemId)"
				/>
			</div>
			<!-- It takes the focus as a file opens, and its name says which. -->
			<div
				ref="reader"
				class="reader"
				role="group"
				:aria-label="
					names.get(fileId ?? '') ?? (group ? patternNames.get(group.id) : 'No open file')
				"
				tabindex="-1"
			>
				<PatternReader
					v-if="group"
					:key="group.id"
					:pattern="group"
					:name="patternNames.get(group.id) ?? group.ruleId"
					:file="representative"
					:patch="patches.state"
					:marked="work.marked"
					@select="open"
					@retry="loadPatch"
					@reopen="reopen(group, $event)"
				/>
				<div v-else-if="file === undefined" class="reader-empty">
					<p>No file is open. Choose one from the navigator or the map.</p>
					<UiButton
						v-if="readOnly ? files.length > 0 : !isDone"
						:label="readOnly ? 'Open the first file' : 'Open the first unreviewed file'"
						@click="start"
					/>
				</div>
				<template v-else>
					<RouteStop
						v-if="route && step !== undefined"
						:review="review"
						:route="route"
						:step="step"
						:names="names"
					/>
					<BehaviorDiff
						:review="review"
						:file="file"
						:scope="selected.scope"
						:names="names"
						@scope="selection.select({ scope: $event })"
						@follow="follow"
					/>
					<CodeDiff
						ref="code"
						:key="file.fileId"
						:review="review"
						:file="file"
						:selected="selected"
						:patch="patches.state"
						:names="names"
						:comments="work.notes.comments"
						:drafts="work.notes.drafts"
						:unsaved="work.unsaved"
						:is-marked="work.marked.has(file.fileId)"
						:is-saved="work.saving"
						:saved-where="work.savedWhere"
						:anchor-of="anchorOf"
						:lines-of="linesOf"
						:keep-draft="work.keepDraft"
						:add-comment="work.addComment"
						@retry="loadPatch"
						@toggle="work.toggleMark(file.fileId)"
						@follow="follow"
						@shown="provider.reached('patch')"
						@remove="work.removeComment($event.id)"
						@restore="work.restoreComment"
					/>
				</template>
			</div>
		</div>
		<footer ref="bar" class="review-bar">
			<UiButton
				class="review-bar-navigator"
				:label="isNavigatorOpen ? 'Hide the navigator' : 'Show the navigator'"
				:aria-expanded="isNavigatorOpen"
				variant="quiet"
				icon-only
				@click="isNavigatorOpen ? hideNavigator() : showNavigator()"
			>
				<template #icon><PanelLeft :size="16" /></template>
			</UiButton>
			<!-- Nobody reviews the changes since a comparison, so there's no progress to tell. -->
			<p v-if="isSinceOpen(review)" class="review-progress">
				{{ counted(files.length, "changed file") }}
			</p>
			<p v-else class="review-progress">
				<progress :value="reviewed" :max="files.length" aria-label="Reviewed files" />
				<span>{{ reviewed }} of {{ files.length }}<span class="review-wide"> reviewed</span></span>
			</p>
			<RouteSteps
				v-if="route"
				:review="review"
				:route="route"
				:selected="selected"
				:open="openStep"
			/>
			<!-- The steps beside it already show where the reader is, so this only says it. -->
			<p class="review-status" role="status">
				{{ message }}<span v-if="stepped" class="visually-hidden">{{ stepped }}</span>
			</p>
			<!-- On a narrow page the alert that says this can be scrolled away. Its reader heard it. -->
			<p v-if="work.problem" class="review-problem" aria-hidden="true">{{ work.problem }}</p>
			<div v-if="decided || decideAgain || decisionStanding" class="review-decision">
				<p v-if="decided || decideAgain">{{ decided ?? decideAgain }}</p>
				<SyncStatus v-if="decisionStanding" :standing="decisionStanding" />
			</div>
			<template v-if="!readOnly">
				<UiButton
					:label="decided ? 'Update decision' : 'Finish review'"
					:variant="isDone ? 'primary' : 'secondary'"
					@click="emit('finish')"
				/>
				<UiButton
					label="Mark & next"
					:variant="isDone ? 'secondary' : 'primary'"
					:disabled="!isChanged"
					@click="markAndGoOn"
				/>
			</template>
		</footer>
		<GroupDialog
			:preview="preview"
			:manifest="review.manifest"
			:is-stale="isStale"
			:opens-newest="sync.opensNewest"
			:note="previewNote"
			:problem="isUnsaved ? work.problem : undefined"
			:is-filtering="isFiltering(filter)"
			@close="preview = undefined"
			@confirm="confirmGroup"
			@reopen="reopen(preview?.pattern)"
		/>
	</div>
</template>

<style>
/* The map and the bar stay in place, and the two columns between them scroll. */
.review-changes {
	display: grid;
	flex: 1;
	grid-template-rows: auto minmax(0, 1fr) auto;
	min-block-size: 0;
	min-inline-size: 0;
}

.review-changes > .impact-map {
	gap: 0;
	padding: 0 var(--inset);
	border-block-end: 1px solid var(--ui--base--line);
}

/* The diff needs the room more than the map does here. */
.review-changes .impact-map-stage {
	block-size: clamp(14rem, 24vh, 18rem);
}

/* A map this low has room for its names alone. A point's own name still has its count. */
.review-changes .impact-map-label small {
	display: none;
}

.review-columns {
	display: grid;
	grid-template-columns: minmax(16rem, 22rem) minmax(0, 1fr);
	min-block-size: 0;
}

.review-navigator {
	display: grid;
	min-block-size: 0;
}

.reader {
	/* What's hidden inside stays inside, or it would make the page scroll. */
	position: relative;
	min-block-size: 0;
	overflow-y: auto;
	overflow-wrap: anywhere;
}

/* Each starts right under the header, with no room above it. */
.review-columns,
.reader,
.diff {
	scroll-margin-block: var(--header-cover, 0px) 0;
}

.reader-empty {
	display: grid;
	justify-items: start;
	gap: var(--ui--spacing--md);
	padding: var(--ui--spacing--xl);
}

.diff-head {
	/* Its own controls are never under it. */
	--diff-head: 0px;
	--focus-room: 0px;
	position: sticky;
	z-index: 1;
	inset-block-start: var(--header-cover, 0px);
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 0 var(--ui--spacing--md);
	min-block-size: 2.75rem;
	padding: var(--ui--spacing--xs) var(--ui--spacing--md);
	border-block-end: 1px solid var(--ui--base--line);
	background: var(--ui--base--panel);
}

.diff + .diff {
	border-block-start: 1px solid var(--ui--base--line);
}

.diff-message {
	display: grid;
	justify-items: start;
	gap: var(--ui--spacing--sm);
	padding: var(--ui--spacing--md);
}

.behavior > .diff-message {
	padding: 0;
	color: var(--ui--base--muted);
}

.note-message {
	color: var(--ui--severity--warning);
}

.badge {
	margin-inline-start: var(--ui--spacing--sm);
	padding: 0 0.375rem;
	border-radius: 0.375rem;
	background: var(--ui--added--surface);
	color: var(--ui--added--text);
	font-size: var(--ui--typography--small);
}

.place-links {
	display: flex;
	flex-wrap: wrap;
	gap: 0 var(--ui--spacing--lg);
	margin: 0;
	padding: 0;
	list-style: none;
}

.behavior-section > .place-links {
	padding-inline: var(--ui--spacing--md);
}

.text-button {
	display: inline-flex;
	align-items: center;
	gap: var(--ui--spacing--xs);
	min-block-size: 1.75rem;
	padding: 0;
	border: 0;
	background: none;
	color: var(--ui--focus--ring);
	font: inherit;
	font-size: var(--ui--typography--small);
	text-align: start;
	text-decoration: underline;
	cursor: pointer;
}

.review-bar {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: var(--ui--spacing--sm) var(--ui--spacing--md);
	padding: var(--ui--spacing--sm) var(--inset);
	border-block-start: 1px solid var(--ui--base--line);
	background: var(--ui--base--panel);
}

.review-bar .review-bar-navigator {
	display: none;
}

.review-progress {
	display: flex;
	align-items: center;
	gap: var(--ui--spacing--sm);
	white-space: nowrap;
}

.review-progress > progress {
	inline-size: 6rem;
	block-size: 0.5rem;
	border: 1px solid var(--ui--base--edge);
	border-radius: 1rem;
	background: none;
	overflow: hidden;
	appearance: none;
}

.review-progress > progress::-webkit-progress-bar {
	background: none;
}

.review-progress > progress::-webkit-progress-value {
	background: var(--ui--focus--ring);
}

.review-progress > progress::-moz-progress-bar {
	background: var(--ui--focus--ring);
}

.review-status {
	flex: 1;
	min-inline-size: 0;
	color: var(--ui--base--muted);
}

.review-problem {
	display: none;
	color: var(--ui--severity--warning);
}

@media (pointer: coarse) {
	.text-button {
		min-block-size: 2.75rem;
	}
}

/* The page scrolls as a whole, so the header folds and the map leaves the lines its room. */
@media (max-width: 56rem) {
	.review-changes {
		display: flex;
		flex-direction: column;
	}

	.review-columns {
		flex: 1;
		grid-template-columns: minmax(0, 1fr);
	}

	.reader {
		overflow-y: visible;
	}

	.review-changes:not([data-navigator]) .review-navigator,
	.review-changes[data-navigator] .reader {
		display: none;
	}

	.navigator {
		border-inline-end: 0;
	}

	.review-bar .review-bar-navigator {
		display: inline-flex;
	}

	/* The words of the last action and the decision get a line of their own, above the buttons. */
	.review-status,
	.review-problem,
	.review-decision {
		flex-basis: 100%;
		order: -1;
	}

	.review-problem {
		display: block;
	}

	/* So do the steps, with a button at each end where a thumb reaches it. */
	.review-bar > .route-steps {
		flex-basis: 100%;
		order: -1;
		justify-content: space-between;
	}

	/* Large text breaks between the buttons, so neither leaves the page. */
	.route-steps > p {
		min-inline-size: 0;
		text-align: center;
		white-space: normal;
	}

	.review-status:empty {
		display: none;
	}

	/* It takes no row for what only a screen reader hears. */
	.review-status:has(> .visually-hidden) {
		position: absolute;
	}

	.review-progress {
		margin-inline-end: auto;
	}

	.review-progress > progress,
	.review-wide {
		display: none;
	}

	/* The path names the section here, so its header is one row and leaves the lines more room. */
	.diff-head > #code-diff-title {
		position: absolute;
		inline-size: 1px;
		block-size: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}

	/* Large text still wraps it, or the path would have no room at all. */
	.diff-head > .diff-path {
		flex-basis: 2rem;
	}
}

@media (max-width: 56rem) and (min-height: 30rem) {
	.review-changes {
		--bar-cover: var(--bar-height);
	}

	/* As tall as the page shows, so another file can start at the top before its diff is here. */
	.review-columns {
		min-block-size: calc(100dvh - var(--header-cover, 0px) - var(--bar-cover, 0px));
	}

	.review-bar {
		position: sticky;
		z-index: 2;
		inset-block-end: 0;
	}
}

/*
 * With large text the bar would take a third of a phone. A `rem` here follows the text's size,
 * which it doesn't in a media query.
 */
@container reading (max-inline-size: 18rem) {
	.review-changes {
		--bar-cover: 0px;
	}

	.review-bar {
		position: static;
	}
}

/* A low window has no room for anything that stays. */
@media (max-width: 56rem) and (max-height: 29.99rem) {
	.diff-head {
		position: static;
	}
}
</style>
