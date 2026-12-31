<script setup lang="ts">
import {
	Flag,
	FlaskConical,
	LocateFixed,
	RotateCcw,
	Waypoints,
	ZoomIn,
	ZoomOut,
} from "@lucide/vue";
import type { SnapshotManifest } from "@mergemap/contracts";
import { changedEdges } from "@mergemap/graph";
import {
	draw,
	edgesAt,
	fitArea,
	fitConnections,
	frame,
	frameArea,
	initialView,
	levelAt,
	orbit,
	pan,
	pinch,
	pointsAt,
	projectionOf,
	visibleOwner,
	zoomAt,
} from "@mergemap/terrain";
import type {
	Level,
	ScreenPoint,
	TerrainLayout,
	TerrainPoint,
	View,
	Viewport,
} from "@mergemap/terrain";
import { UiButton } from "@mergemap/ui";
import { tokens } from "@mergemap/ui/tokens";
import {
	computed,
	nextTick,
	onBeforeUnmount,
	onMounted,
	shallowRef,
	useId,
	useTemplateRef,
	watch,
} from "vue";
import type { VNode } from "vue";

import type { Scope } from "../review/address";
import { placeLabels } from "../review/map-labels";
import { layoutOf } from "../review/map-layout";
import { fileNames, pointText, undrawnConnections } from "../review/map-text";
import type { PointText } from "../review/map-text";
import { edgesByShown, testFiles } from "../review/test-files";
import { useMapStore } from "../stores/map";
import { mapGestures, panByArrow } from "./map-gestures";
import MapLegend from "./MapLegend.vue";
import UndrawnConnections from "./UndrawnConnections.vue";

/** The most canvas pixels for each CSS pixel. More costs time and shows no difference. */
const MOST_PIXELS = 2;
/** Radians for each pixel of a drag. */
const ORBIT_SPEED = 0.007;
/** How much one press of a zoom button zooms. */
const ZOOM_STEP = 1.5;
/** The room that fitting the connections leaves for labels, in CSS pixels. */
const FIT_MARGIN = 48;

const { manifest, changedLines, selectedFileId, selectedAreaId, scope, markerOf } = defineProps<{
	/** One snapshot for as long as the map is mounted, so a screen keys the map by its ID. */
	manifest: SnapshotManifest;
	/** How many lines changed in each file, by file ID. */
	changedLines?: Record<string, number>;
	selectedFileId?: string;
	/** A system or a subsystem, which is then selected in place of the file. */
	selectedAreaId?: string;
	/**
	 * The scope the open file is read at, which the camera follows. Without one, the map stays where
	 * the reviewer put it, and a point with no changed file can be chosen too.
	 */
	scope?: Scope;
	/** What a point's marker says, like `1 open finding`. */
	markerOf?: (point: TerrainPoint) => string | undefined;
}>();
defineSlots<{
	/** What to use when the map can't be drawn. */
	fallback?: () => Array<VNode>;
}>();
const emit = defineEmits<{
	select: [point: TerrainPoint];
	/** The map can't be drawn, and the reviewer asks for Tree instead. */
	tree: [];
	/** The map is on the page for the first time. */
	drawn: [];
}>();
/** Where the camera is. Unset, it shows the whole map. */
const view = defineModel<View>("view");

const id = useId();
const stage = useTemplateRef("stage");
const canvas = useTemplateRef("canvas");
const layout = shallowRef<TerrainLayout>();
const viewport = shallowRef<Viewport>({ width: 0, height: 0, pixelRatio: 1 });
const failed = shallowRef(false);

/** What the status says, and whether showing the test files would help. */
interface Message {
	text: string;
	offersTests?: boolean;
}
/** What a choice that opened nothing says. */
const notice = shallowRef<Message>();

const settings = useMapStore();
const names = fileNames(manifest);
const connections = changedEdges(manifest);
const tests = testFiles(manifest);
const hidden = computed<ReadonlySet<string>>(() => (settings.showsTests ? new Set() : tests));
// Only what's drawn leaves the tests out. The layout has them, so nothing moves.
const byShown = computed(() => edgesByShown(connections, hidden.value));
const isFileHidden = computed(
	() =>
		selectedAreaId === undefined &&
		selectedFileId !== undefined &&
		hidden.value.has(selectedFileId),
);

const isAllHidden = computed(
	() => manifest.files.length > 0 && manifest.files.every(({ fileId }) => hidden.value.has(fileId)),
);
const hiddenMessage = computed<Message | undefined>(() => {
	if (isAllHidden.value) {
		return {
			text: "This change only touches test files, and the map hides them.",
			offersTests: true,
		};
	}
	const name = isFileHidden.value && names.get(selectedFileId ?? "");
	return name
		? { text: `${name} is a test, and the map hides tests.`, offersTests: true }
		: undefined;
});
/** What's hidden is known before the map is drawn, so its longer sentence never moves the page. */
const status = computed<Message | undefined>(
	() =>
		notice.value ??
		hiddenMessage.value ??
		(layout.value === undefined ? { text: "Drawing the map…" } : undefined),
);

function fail(error: unknown): void {
	// oxlint-disable-next-line no-console -- the sentence on the page doesn't say why, and nothing else would.
	console.error("The impact map can't be drawn.", error);
	failed.value = true;
}

let context: CanvasRenderingContext2D | null = null;
const resized = new ResizeObserver(([entry]) => {
	if (entry !== undefined) {
		const { width, height } = entry.contentRect;
		viewport.value = { width, height, pixelRatio: Math.min(devicePixelRatio, MOST_PIXELS) };
	}
});

onMounted(async () => {
	context = canvas.value?.getContext("2d") ?? null;
	if (context === null || stage.value === null) {
		fail(new Error("The browser gives no 2D canvas."));
		return;
	}
	resized.observe(stage.value);
	try {
		layout.value = await layoutOf(manifest, changedLines);
	} catch (error) {
		fail(error);
	}
});

/** Everything the camera's functions need, once there's a map to show. */
const shown = computed(() => {
	const { width, height } = viewport.value;
	return layout.value !== undefined && width > 0 && height > 0
		? {
				layout: layout.value,
				viewport: viewport.value,
				view: view.value ?? initialView(layout.value),
			}
		: undefined;
});
/** It reads its own last value, so a zoom at rest on a threshold doesn't flicker. */
const level = computed<Level>((before) =>
	shown.value === undefined
		? (before ?? "system")
		: levelAt(shown.value.layout, shown.value.view, shown.value.viewport, before),
);
const edges = computed(
	() => layout.value && edgesAt(layout.value, byShown.value.shown, level.value, selectedFileId),
);

const undrawn = computed(
	() => edges.value && undrawnConnections(edges.value, names, byShown.value.hidden),
);

/** Whether a point is a system or a subsystem, and not a file or a group of them. */
const isArea = ({ kind }: TerrainPoint): boolean => kind === "system" || kind === "subsystem";

/** A point's label, and where the point is. */
interface Place extends PointText {
	key: string;
	marker?: string;
	point: TerrainPoint;
	title: string;
	isSelected: boolean;
}

const places = computed<Array<Place>>(() => {
	if (layout.value === undefined) {
		return [];
	}
	const regionNames = new Map(layout.value.regions.map((region) => [region.id, region.name]));
	return pointsAt(layout.value, level.value, selectedFileId, hidden.value).map((point) => {
		const named = point.kind === "file" ? names : regionNames;
		const text = pointText(point, named.get(point.id) ?? point.id);
		const marker = markerOf?.(point);
		return {
			...text,
			marker,
			key: `${point.kind} ${point.id}`,
			point,
			title: [text.name, text.detail, marker].filter(Boolean).join(", "),
			isSelected:
				selectedAreaId === undefined
					? selectedFileId !== undefined &&
						[...point.fileIds, ...point.hiddenFileIds].includes(selectedFileId)
					: isArea(point) && point.id === selectedAreaId,
		};
	});
});

const onScreen = computed(() => {
	if (shown.value === undefined) {
		return [];
	}
	const { width, height } = shown.value.viewport;
	const projection = projectionOf(shown.value.layout, shown.value.view, shown.value.viewport);
	return places.value.map((place) => {
		const at = projection.point(place.point.position);
		return {
			...place,
			at,
			isInside: at.x >= 0 && at.x <= width && at.y >= 0 && at.y <= height,
			// A point past the edge waits on it, so its button never widens or scrolls the page.
			style: {
				insetInlineStart: `${Math.min(width, Math.max(0, at.x))}px`,
				insetBlockStart: `${Math.min(height, Math.max(0, at.y))}px`,
			},
		};
	});
});

const hovered = shallowRef<string>();
const focused = shallowRef<string>();
const labelElements = useTemplateRef<Array<HTMLElement>>("labels");
const labelSizes = shallowRef(new Map<string, { width: number; height: number }>());

// A label's size is the browser's to say. It changes with the points shown and the map's width.
watch(
	[places, viewport],
	() => {
		labelSizes.value = new Map(
			(labelElements.value ?? []).map(({ dataset, offsetWidth, offsetHeight }) => [
				dataset.key ?? "",
				{ width: offsetWidth, height: offsetHeight },
			]),
		);
	},
	{ flush: "post" },
);

/** Which labels get their place first: what a person points at, then the selection, then the most files. */
const rank = ({ key, isSelected, point }: Place): number => {
	if (key === hovered.value) {
		return Number.POSITIVE_INFINITY;
	}
	if (key === focused.value) {
		return Number.MAX_VALUE;
	}
	if (isSelected) {
		return Number.MAX_SAFE_INTEGER;
	}
	return point.fileIds.length;
};

const labelStyles = computed(() => {
	const labels = onScreen.value
		.filter(({ isInside }) => isInside)
		.sort((a, b) => (rank(a) === rank(b) ? 0 : rank(b) - rank(a)))
		.flatMap((place) => {
			const size = labelSizes.value.get(place.key);
			return size === undefined
				? []
				: [
						{
							key: place.key,
							...place.at,
							...size,
							leads: rank(place) >= Number.MAX_SAFE_INTEGER,
						},
					];
		});
	const at = new Map(labels.map(({ key, x, y }) => [key, { x, y }]));
	return new Map(
		[...placeLabels(labels, viewport.value)].map(([key, { left, top }]) => {
			const { x = 0, y = 0 } = at.get(key) ?? {};
			return [key, { transform: `translate(${left - x}px, ${top - y}px)` }];
		}),
	);
});

let isDrawn = false;
// One draw for each change, after the page has it. Nothing runs between changes.
watch(
	[shown, edges, () => selectedFileId, () => selectedAreaId],
	() => {
		if (context === null || shown.value === undefined || edges.value === undefined) {
			return;
		}
		const { width, height, pixelRatio } = shown.value.viewport;
		const size = { width: Math.round(width * pixelRatio), height: Math.round(height * pixelRatio) };
		// Setting a canvas's size clears it and gives it a new buffer, even at the same size.
		if (context.canvas.width !== size.width || context.canvas.height !== size.height) {
			Object.assign(context.canvas, size);
		}
		draw(context, {
			...shown.value,
			level: level.value,
			edges: edges.value,
			palette: tokens.terrain,
			hiddenFileIds: hidden.value,
			...(selectedFileId !== undefined && { selectedFileId }),
			...(selectedAreaId !== undefined && { selectedAreaId }),
		});
		if (!isDrawn) {
			isDrawn = true;
			emit("drawn");
		}
	},
	{ flush: "post" },
);

/** Moves the camera, once there's a map. */
function look(from: (current: NonNullable<typeof shown.value>) => View): void {
	if (shown.value !== undefined) {
		view.value = from(shown.value);
	}
}

const moves = {
	orbit: ({ x, y }: ScreenPoint) =>
		look((now) => orbit(now.view, { yaw: -x * ORBIT_SPEED, pitch: y * ORBIT_SPEED })),
	pan: (by: ScreenPoint) => look((now) => pan(now.layout, now.view, now.viewport, by)),
	zoom: (ratio: number, at: ScreenPoint) =>
		look((now) => zoomAt(now.layout, now.view, now.viewport, now.view.zoom * ratio, at)),
	pinch: (...fingers: [Parameters<typeof pinch>[3], Parameters<typeof pinch>[4]]) =>
		look((now) => pinch(now.layout, now.view, now.viewport, ...fingers)),
};
const gestures = mapGestures(moves);

const middle = (): ScreenPoint => ({
	x: viewport.value.width / 2,
	y: viewport.value.height / 2,
});
/** What the camera goes to: the selected area, or the closest one on the map to a hidden file. */
const targetArea = computed(() =>
	isFileHidden.value && layout.value !== undefined
		? visibleOwner(layout.value, selectedFileId ?? "", hidden.value)
		: selectedAreaId,
);
const targetFile = computed(() => (isFileHidden.value ? undefined : selectedFileId));
function center(): void {
	const [fileId, areaId] = [targetFile.value, targetArea.value];
	if (areaId !== undefined) {
		look((now) => frameArea(now.layout, now.view, now.viewport, areaId));
	} else if (fileId !== undefined) {
		look((now) => frame(now.layout, now.view, now.viewport, fileId, scope ?? "file"));
	}
}
function fit(): void {
	const [fileId, areaId] = [targetFile.value, targetArea.value];
	const { shown: drawn } = byShown.value;
	if (areaId !== undefined) {
		look((now) => fitArea(now.layout, now.view, now.viewport, drawn, areaId, FIT_MARGIN));
	} else if (fileId !== undefined) {
		look((now) => fitConnections(now.layout, now.view, now.viewport, drawn, fileId, FIT_MARGIN));
	}
}

const tools = computed(() => {
	const needsSelection = targetFile.value === undefined && targetArea.value === undefined;
	return [
		{ label: "Zoom in", icon: ZoomIn, run: () => moves.zoom(ZOOM_STEP, middle()) },
		{ label: "Zoom out", icon: ZoomOut, run: () => moves.zoom(1 / ZOOM_STEP, middle()) },
		{ label: "Fit connections", icon: Waypoints, run: fit, disabled: needsSelection },
		{ label: "Center selection", icon: LocateFixed, run: center, disabled: needsSelection },
		{ label: "Reset the map", icon: RotateCcw, run: () => (view.value = undefined) },
	];
});

/** Whether the map already shows the selection at its scope, or its file on its own at any level. */
const isInView = ({ point, isSelected, isInside }: (typeof onScreen.value)[number]): boolean =>
	isSelected && isInside && (level.value === scope || (scope === "file" && point.kind === "file"));

/** Brings the selection in, where the camera follows it and it isn't in view already. */
function follow(): void {
	if (scope !== undefined && !onScreen.value.some(isInView)) {
		center();
	}
}

// A selection made on the map is already in view, and the camera stays. Any other is brought in.
watch([() => selectedFileId, () => scope], () => {
	notice.value = undefined;
	follow();
});

const testsButton = useTemplateRef("testsButton");
function showTests(shows: boolean): void {
	settings.showTests(shows);
	notice.value = undefined;
	// The open file comes or goes with the other tests. The camera stays for any other.
	if (selectedFileId !== undefined && tests.has(selectedFileId)) {
		follow();
	}
}
/** The offer goes away with its message, so the focus goes to the button that takes it back. */
async function acceptOffer(): Promise<void> {
	showTests(true);
	await nextTick();
	testsButton.value?.querySelector("button")?.focus();
}

function choose({ point, name }: Place): void {
	const opensNothing = scope !== undefined && point.fileIds.length === 0;
	const hidesSome = point.hiddenFileIds.length > 0;
	notice.value = opensNothing
		? {
				text: hidesSome
					? `Only hidden tests changed in ${name}.`
					: `${name} has no changed files to open.`,
				offersTests: hidesSome,
			}
		: undefined;
	emit("select", point);
}

/** The keyboard reaches every point, so one past the edge comes to the middle. */
function reach({ key, at, isInside }: (typeof onScreen.value)[number]): void {
	focused.value = key;
	if (!isInside) {
		const { x, y } = middle();
		moves.pan({ x: x - at.x, y: y - at.y });
	}
}
</script>

<template>
	<section class="impact-map" :aria-labelledby="`${id}-title`" :aria-describedby="`${id}-help`">
		<header class="impact-map-head" @keydown="panByArrow($event, moves)">
			<h3 :id="`${id}-title`">Impact map</h3>
			<div v-if="!failed" class="impact-map-tools">
				<span v-if="tests.size > 0" ref="testsButton" class="impact-map-tests">
					<UiButton
						label="Show test files"
						title="Show test files"
						:pressed="settings.showsTests"
						variant="quiet"
						icon-only
						@click="showTests(!settings.showsTests)"
					>
						<template #icon><FlaskConical :size="16" /></template>
					</UiButton>
				</span>
				<UiButton
					v-for="{ label, icon, run, disabled } in tools"
					:key="label"
					:label="label"
					:title="label"
					:disabled="disabled"
					variant="quiet"
					icon-only
					@click="run"
				>
					<template #icon><component :is="icon" :size="16" /></template>
				</UiButton>
			</div>
		</header>
		<!-- It takes focus from a press, so the arrow keys work after one, and Tab goes to its points. -->
		<div
			v-if="!failed"
			ref="stage"
			class="impact-map-stage"
			tabindex="-1"
			v-on="gestures"
			@keydown="panByArrow($event, moves)"
		>
			<canvas ref="canvas" aria-hidden="true" />
			<button
				v-for="place in onScreen"
				:key="place.key"
				type="button"
				class="impact-map-point"
				:class="{ 'is-outside': !place.isInside }"
				:style="place.style"
				:aria-label="place.title"
				:aria-current="place.isSelected ? 'true' : undefined"
				@click="choose(place)"
				@focus="reach(place)"
				@blur="focused = undefined"
				@pointerenter="hovered = place.key"
				@pointerleave="hovered = undefined"
			>
				<span
					ref="labels"
					class="impact-map-label"
					:class="{ 'is-placed': labelStyles.has(place.key) }"
					:data-key="place.key"
					:style="labelStyles.get(place.key)"
				>
					<span>
						<span>{{ place.name }}</span>
						{{ " " }}
						<small v-if="place.detail">{{ place.detail }}</small>
						<span v-if="place.marker" class="impact-map-marker">
							<Flag :size="12" />
							{{ place.marker }}
						</span>
					</span>
				</span>
			</button>
		</div>
		<footer class="impact-map-foot">
			<!-- It holds its place while the map loads, so nothing below moves. -->
			<div v-if="!failed" class="impact-map-lists">
				<UndrawnConnections
					:class="{ 'is-waiting': undrawn === undefined }"
					:manifest="manifest"
					:groups="undrawn ?? []"
				/>
				<MapLegend />
			</div>
			<!-- The status stays in the page while it is empty, or a screen reader would miss its text. -->
			<div class="impact-map-says">
				<p v-show="!status && !failed" :id="`${id}-help`">
					<span class="impact-map-mouse">
						Drag to turn, scroll or pinch to zoom, Shift-drag or arrow keys to move.
					</span>
					<span class="impact-map-touch">Drag to turn, two fingers to move and zoom.</span>
				</p>
				<p role="status">
					<template v-if="failed">
						The map can't be drawn here.
						<slot name="fallback">
							Use
							<button type="button" class="impact-map-tree" @click="emit('tree')">Tree</button> to
							reach every changed file.
						</slot>
					</template>
					<template v-else-if="status">
						{{ status.text }}
						<button
							v-if="status.offersTests"
							type="button"
							class="impact-map-offer"
							@click="acceptOffer"
						>
							Show test files
						</button>
					</template>
				</p>
			</div>
		</footer>
	</section>
</template>

<style>
.impact-map {
	container-type: inline-size;
	display: grid;
	gap: var(--ui--spacing--sm);
	min-inline-size: 0;
}

.impact-map-head {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
}

.impact-map-tools {
	display: flex;
	flex-wrap: wrap;
}

.impact-map-stage {
	position: relative;
	block-size: clamp(15rem, 42vh, 30rem);
	/* The help below says how to move the map, so a finger on it never scrolls the page. */
	touch-action: none;
	border-radius: var(--ui--base--radius);
	background: var(--ui--terrain--background);
	overflow: clip;
	cursor: grab;
	user-select: none;
}

.impact-map-stage:active {
	cursor: grabbing;
}

.impact-map-stage > canvas {
	position: absolute;
	inset: 0;
	inline-size: 100%;
	block-size: 100%;
}

.impact-map-point {
	position: absolute;
	inline-size: 1.5rem;
	block-size: 1.5rem;
	margin: -0.75rem;
	padding: 0;
	border: 0;
	border-radius: 50%;
	background: none;
	color: var(--ui--base--text);
	font: inherit;
	font-size: var(--ui--typography--small);
	line-height: 1.25;
	cursor: pointer;
}

.impact-map-point:focus-visible {
	border-radius: 50%;
	outline-offset: 0;
}

.impact-map-point.is-outside {
	opacity: 0;
	pointer-events: none;
}

/* It starts at the point's center, and its place is measured from there. */
.impact-map-label {
	position: absolute;
	inset-block-start: 50%;
	inset-inline-start: 50%;
	max-inline-size: 22rem;
	visibility: hidden;
}

.impact-map-label.is-placed {
	visibility: visible;
}

.impact-map-label > span {
	display: block;
	padding: 0.1875rem var(--ui--spacing--sm);
	border: 1px solid transparent;
	border-radius: 0.3125rem;
	background: var(--ui--terrain--background);
	white-space: nowrap;
	text-overflow: ellipsis;
	overflow: hidden;
}

.impact-map-label small {
	color: var(--ui--base--muted);
	font-size: inherit;
}

.impact-map-marker {
	display: flex;
	align-items: center;
	gap: 0.25rem;
	color: var(--ui--severity--warning);
}

/*
 * A narrow map has room for its names alone. The button's own name still has the count. A label
 * with a marker is as wide without it, and reads as the button's name does.
 */
@container (max-inline-size: 30rem) {
	.impact-map-label {
		max-inline-size: 16rem;
	}

	.impact-map-label small:not(:has(+ .impact-map-marker)) {
		display: none;
	}
}

.impact-map-point:hover .impact-map-label > span {
	border-color: var(--ui--terrain--border);
}

.impact-map-point[aria-current] .impact-map-label > span {
	border-color: var(--ui--terrain--borderActive);
}

.impact-map-foot {
	display: flex;
	flex-wrap: wrap;
	align-items: baseline;
	justify-content: space-between;
	gap: 0 var(--ui--spacing--xl);
	color: var(--ui--base--muted);
	font-size: var(--ui--typography--small);
}

/* Side by side, a short message would fit and a longer one would wrap and push the page down. */
@container (max-inline-size: 48rem) {
	.impact-map-foot {
		display: block;
	}
}

.impact-map-lists {
	display: flex;
	flex-wrap: wrap;
	gap: 0 var(--ui--spacing--xl);
	min-inline-size: 0;
}

/* An open list takes a row of its own, so its lines aren't squeezed beside the other. */
.impact-map-lists > [open] {
	flex-basis: 100%;
}

.impact-map-lists > .is-waiting {
	visibility: hidden;
}

.impact-map-says {
	padding-block: var(--ui--spacing--xs);
}

.impact-map-tests {
	display: inline-flex;
}

:is(.impact-map-tree, .impact-map-offer) {
	min-inline-size: 1.5rem;
	min-block-size: 1.5rem;
	padding: 0;
	border: 0;
	background: none;
	color: var(--ui--focus--ring);
	font: inherit;
	text-decoration: underline;
	cursor: pointer;
}

.impact-map-touch {
	display: none;
}

@media (pointer: coarse) {
	/* A finger gets a taller target than the label it sees. */
	.impact-map-label::before {
		content: "";
		position: absolute;
		inset-block: -0.625rem;
		inset-inline: 0;
	}

	.impact-map-mouse {
		display: none;
	}

	.impact-map-touch {
		display: inline;
	}
}
</style>
