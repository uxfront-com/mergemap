<script setup lang="ts">
import { PanelTopOpen } from "@lucide/vue";
import type { View } from "@mergemap/terrain";
import { UiButton } from "@mergemap/ui";
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";

import AccountBar from "../../../components/AccountBar.vue";
import ActivityTab from "../../../components/ActivityTab.vue";
import ChecksTab from "../../../components/ChecksTab.vue";
import CitationProblems from "../../../components/CitationProblems.vue";
import CommitsTab from "../../../components/CommitsTab.vue";
import CommitStrip from "../../../components/CommitStrip.vue";
import ComparisonStrip from "../../../components/ComparisonStrip.vue";
import DecisionDialog from "../../../components/DecisionDialog.vue";
import FindingsTab from "../../../components/FindingsTab.vue";
import { useFoldingHeader } from "../../../components/folding-header";
import OverviewTab from "../../../components/OverviewTab.vue";
import ReviewChanges from "../../../components/ReviewChanges.vue";
import ReviewTabs from "../../../components/ReviewTabs.vue";
import { tabDisplay } from "../../../components/tabs";
import type { FindingFilter } from "../../../components/tabs";
import UnsentWork from "../../../components/UnsentWork.vue";
import { writeAddress } from "../../../review/address";
import { commitPlace } from "../../../review/commit-place";
import { isSinceOpen } from "../../../review/comparisons";
import { guessedOwners } from "../../../review/coverage";
import { decideAgainText } from "../../../review/earlier";
import { noFilter } from "../../../review/navigator";
import { isReadOnly } from "../../../review/opened";
import { checkWords } from "../../../review/provider-check";
import { counted, decisionWords, shortRevision } from "../../../review/words";
import { useEarlierStore } from "../../../stores/earlier";
import { useFindingsStore } from "../../../stores/findings";
import { useReviewProvider, useReviewStore } from "../../../stores/review";
import { useSelectionStore } from "../../../stores/selection";
import { useSyncStore } from "../../../stores/sync";
import { useWorkStore } from "../../../stores/work";
import type { Decision } from "../../../stores/work";

const route = useRoute();
const router = useRouter();
const reviews = useReviewStore();
const selection = useSelectionStore();
const work = useWorkStore();
const findings = useFindingsStore();
const sync = useSyncStore();
const earlier = useEarlierStore();
const { account } = useReviewProvider();

const review = computed(() =>
	reviews.state.status === "ready" ? reviews.state.review : undefined,
);
const revisions = computed(() => {
	const comparison = review.value?.manifest.comparison;
	return comparison && [comparison.base, comparison.head].map(shortRevision);
});
const tab = computed(() => selection.address.tab);

/** Where the map's camera is. The page keeps it, so it's still there after another tab. */
const mapView = shallowRef<View>();
/** What narrows the navigator, which the page keeps for the same reason. */
const filter = ref(noFilter());
watch(
	() => review.value?.manifest,
	() => {
		mapView.value = undefined;
		filter.value = noFilter();
	},
);

/** Where the camera of each Overview is, by its comparison. It's apart from the one above. */
const overviewViews = shallowRef(new Map<string, View>());
const comparisonKey = computed(() => `${review.value?.id} ${review.value?.manifest.comparison.id}`);
const overviewView = computed({
	get: () => overviewViews.value.get(comparisonKey.value),
	set: (view) => {
		const views = new Map(overviewViews.value);
		if (view === undefined) {
			views.delete(comparisonKey.value);
		} else {
			views.set(comparisonKey.value, view);
		}
		overviewViews.value = views;
	},
});
const findingFilter = ref<FindingFilter>({ kind: "", status: "" });

const isDeciding = ref(false);
/** Whether the open dialog's last try to save failed. */
const isUndecided = ref(false);
watch(isDeciding, () => (isUndecided.value = false));
const decided = computed(() => {
	const { decision } = work.notes;
	return decision && `${decisionWords[decision.kind]} at ${shortRevision(decision.head)}`;
});
const decideAgain = computed(() =>
	earlier.decision && review.value ? decideAgainText(earlier.decision, review.value) : undefined,
);
// Back can leave an open dialog for a comparison that takes no decision.
watch(
	() => review.value !== undefined && isReadOnly(review.value),
	() => (isDeciding.value = false),
);
const unreviewed = computed(
	() => review.value?.manifest.files.filter(({ fileId }) => !work.marked.has(fileId)).length ?? 0,
);
async function decide(kind: Decision["kind"], body: string): Promise<void> {
	isUndecided.value = false;
	if (await work.decide(kind, body)) {
		isDeciding.value = false;
	} else {
		isUndecided.value = true;
	}
}

const header = useTemplateRef("header");
const { isFolded, open: openHeader } = useFoldingHeader(header, useTemplateRef("title"));
const focusHome = () =>
	header.value?.querySelector<HTMLElement>(".home")?.focus({ preventScroll: true });
function showHeader(): void {
	openHeader();
	focusHome();
}
/** A press gives the link the focus too, and it would move away before the click. */
function onHomeFocus({ target }: FocusEvent): void {
	if ((target as HTMLElement).matches(":focus-visible")) {
		openHeader();
	}
}
const opener = useTemplateRef("opener");
// Scrolling to the top opens the header too, and takes the button away with its focus.
watch(isFolded, (now) => {
	if (!now && opener.value?.contains(document.activeElement)) {
		focusHome();
	}
});

/** Whether the page is the reader, whose parts stay in place around what scrolls. */
const isReading = computed(
	() => tab.value === "review-changes" && !ambiguous.value && selection.selected !== undefined,
);

const isReady = computed(
	() =>
		review.value !== undefined &&
		selection.selected !== undefined &&
		work.isRead &&
		findings.isRead &&
		ambiguous.value === undefined,
);
/** Where the owners come from, on the two tabs that show them. */
const ownersNote = computed(() =>
	review.value !== undefined && (tab.value === "overview" || tab.value === "review-changes")
		? guessedOwners(review.value.manifest)
		: undefined,
);
/** How the files compare with GitHub's list, on every tab when they don't or nobody could tell. */
const filesCheck = computed(() => {
	const check = review.value?.providerCheck;
	return check && checkWords(check);
});
const alerts = computed(() => [
	...(filesCheck.value?.as === "alert" ? [filesCheck.value.text] : []),
	...(work.problem === undefined ? [] : [work.problem]),
	...work.notices,
	...(sync.failed.length === 0
		? []
		: [
				`Mergemap doesn't have ${counted(sync.failed.length, "thing")} you did. Unsent work says why.`,
			]),
	...selection.problems.map(({ message }) => message),
]);
const main = useTemplateRef("main");
/** The tab and the comparison that show, once they do. */
const shown = computed(() => (isReady.value ? `${tab.value} ${comparisonKey.value}` : undefined));
let before: string | undefined;
// A link inside a tab goes away with it. The focus then goes on from the start of what it opened.
watch(
	shown,
	async (now) => {
		if (now === undefined) {
			return;
		}
		const isMove = before !== undefined;
		before = now;
		await nextTick();
		if (isMove && document.activeElement === document.body) {
			main.value?.focus({ preventScroll: true });
		}
	},
	{ flush: "post" },
);

const changes = useTemplateRef("changes");
/** Goes on to the file that a link of the earlier work opened, since its list has closed. */
async function onFollowed(): Promise<void> {
	await nextTick();
	await changes.value?.land();
	if (document.activeElement === document.body) {
		main.value?.focus({ preventScroll: true });
	}
}

/** An address with two comparisons doesn't say which revisions to show, so the page shows neither. */
const ambiguous = computed(() =>
	selection.problems.find(({ part }) => part === "comparison" || part === "since"),
);

watch(
	[
		() => selection.address.reviewId,
		() => selection.address.selection.comparisonId,
		() => selection.address.selection.since,
	],
	([reviewId, comparisonId, since]) => void reviews.open(reviewId, comparisonId, since),
	{ immediate: true },
);

/** Whether the open tab shows nothing of the changes since a comparison, which are open. */
const isOfLatest = computed(
	() =>
		review.value !== undefined &&
		isSinceOpen(review.value) &&
		["findings", "checks", "activity"].includes(tab.value ?? ""),
);

/** The review with no comparison in its address, which is its newest one. */
const newest = computed(() => {
	const { reviewId, tab: open } = selection.address;
	return writeAddress({ reviewId, tab: open, selection: { scope: "file", view: "plan" } });
});

/** Goes to the sign-in, which leads back here. */
async function signIn(): Promise<void> {
	account?.signIn.remember(route.fullPath);
	await router.push("/sign-in");
}
watch(
	() => reviews.state.status,
	(status) => {
		if (status === "signed-out") {
			account?.signIn.remember(route.fullPath);
			void router.replace("/sign-in");
		}
	},
	{ immediate: true },
);

// Each place has one address. An address with a problem stays as it is, for the reader to see.
watch(
	() =>
		selection.selected !== undefined && selection.problems.length === 0
			? writeAddress(selection.address)
			: undefined,
	(address) => {
		if (address !== undefined && router.resolve(address).fullPath !== route.fullPath) {
			void router.replace(address);
		}
	},
	{ immediate: true },
);
</script>

<template>
	<div class="app" :class="{ 'is-fixed': isReading }">
		<!-- On a narrow page it folds down to the title and the tabs. -->
		<div ref="header" class="masthead">
			<header class="top">
				<RouterLink class="home" to="/" @focus="onHomeFocus">Mergemap</RouterLink>
				<div ref="title" class="top-title">
					<h1>{{ review?.title ?? selection.address.reviewId }}</h1>
					<!-- Hidden, it keeps its room, so the title never wraps anew as the header folds. -->
					<span ref="opener" class="top-opener" :class="{ 'is-offered': isFolded }">
						<UiButton
							label="Show the full header"
							title="Show the full header"
							variant="quiet"
							icon-only
							@click="showHeader"
						>
							<template #icon><PanelTopOpen :size="16" /></template>
						</UiButton>
					</span>
				</div>
				<p v-if="revisions && !ambiguous">
					From <code>{{ revisions[0] }}</code> to <code>{{ revisions[1] }}</code>
				</p>
				<UnsentWork v-if="isReady && review" :review="review" />
				<AccountBar v-if="account" :account="account" />
			</header>
			<ReviewTabs v-if="isReady && review" :address="selection.address" :review="review" />
		</div>
		<main v-if="ambiguous" class="page">
			<p role="alert">{{ ambiguous.message }}</p>
		</main>
		<main v-else-if="reviews.state.status === 'not-found'" class="page">
			<p role="alert">{{ reviews.state.message }}</p>
		</main>
		<main v-else-if="reviews.state.status === 'other-revision'" class="page">
			<p role="alert">{{ reviews.state.message }}</p>
			<p>
				The review may have moved to another revision since.
				<RouterLink :to="newest">Open it as it is now</RouterLink>.
			</p>
		</main>
		<main v-else-if="reviews.state.status === 'failed'" class="page">
			<p role="alert">This review can't be opened. {{ reviews.state.message }}</p>
			<!-- A plain link loads the page again, since a browser may keep a failed import. -->
			<p><a :href="route.fullPath">Try again</a></p>
		</main>
		<template v-else-if="review && selection.selected && isReady">
			<CommitStrip v-if="review.manifest !== review.full" :review="review" />
			<ComparisonStrip
				:review="review"
				:file="tab === 'review-changes' ? selection.selected.file : undefined"
				@followed="onFollowed"
			/>
			<main
				ref="main"
				tabindex="-1"
				:aria-describedby="review.history && 'open-comparison'"
				:class="isReading ? 'reading' : 'page'"
			>
				<div
					v-if="
						alerts.length > 0 ||
						filesCheck?.as === 'note' ||
						ownersNote ||
						work.citationProblems.length > 0 ||
						sync.signInNeeded ||
						sync.isBehind
					"
					class="alerts"
				>
					<p v-if="sync.signInNeeded" role="alert">
						<template v-if="sync.signsIn">
							Your session has ended, so your work waits in this browser.
							<UiButton label="Sign in" @click="signIn" />
						</template>
						<template v-else>
							Your sign-in to Mergemap has ended, so your work waits on this machine. Run
							<code>mergemap</code> again to renew it.
						</template>
					</p>
					<p v-if="sync.isBehind" role="alert">
						This review has moved on since this page opened, so what you do here isn't
						{{ sync.signsIn ? "sent" : "saved" }}.
						<template v-if="sync.opensNewest">
							<!-- A plain link loads the page again, since this comparison is open already. -->
							<a :href="router.resolve(newest).href">Open it as it is now</a>.
						</template>
						<template v-else>Open this review from the latest mergemap run.</template>
					</p>
					<p v-for="message in alerts" :key="message" role="alert">{{ message }}</p>
					<p v-if="filesCheck?.as === 'note'">{{ filesCheck.text }}</p>
					<p v-if="ownersNote">{{ ownersNote }}</p>
					<CitationProblems
						v-if="work.citationProblems.length > 0"
						:problems="work.citationProblems"
					/>
				</div>
				<template v-if="tab">
					<!-- The reader needs the room, Overview starts with a title, and their tabs name them. -->
					<h2 :class="{ 'visually-hidden': isReading || tab === 'overview' }">
						{{ tabDisplay[tab].label }}
					</h2>
					<ReviewChanges
						v-if="tab === 'review-changes'"
						ref="changes"
						:key="review.manifest.snapshotId"
						v-model:map-view="mapView"
						v-model:filter="filter"
						:review="review"
						:selected="selection.selected"
						:decided="decided"
						:decide-again="decideAgain"
						@finish="isDeciding = true"
					/>
					<OverviewTab
						v-else-if="tab === 'overview'"
						:key="review.manifest.snapshotId"
						v-model:map-view="overviewView"
						:review="review"
						:selected="selection.selected"
						:decided="decided"
						:decide-again="decideAgain"
						@finish="isDeciding = true"
					/>
					<p v-else-if="isOfLatest">
						Findings, checks and activity belong to the latest comparison, and not to the changes
						that are open here.
					</p>
					<FindingsTab
						v-else-if="tab === 'findings'"
						v-model:filter="findingFilter"
						:review="review"
						:chosen-id="selection.selected.anchor?.id"
					/>
					<ChecksTab v-else-if="tab === 'checks'" :review="review" />
					<CommitsTab v-else-if="tab === 'commits'" :review="review" />
					<ActivityTab v-else :key="review.manifest.snapshotId" :review="review" />
				</template>
			</main>
			<DecisionDialog
				:open="isDeciding"
				:decision="work.notes.decision"
				:findings="findings.open"
				:unreviewed="unreviewed"
				:commit="commitPlace(review)"
				:is-saved="work.saving"
				:is-sent="sync.isTracked"
				:saved-where="work.savedWhere"
				:problem="isUndecided ? work.problem : undefined"
				@close="isDeciding = false"
				@save="decide"
			/>
		</template>
		<main v-else class="page">
			<p role="status">Opening the review…</p>
		</main>
	</div>
</template>
