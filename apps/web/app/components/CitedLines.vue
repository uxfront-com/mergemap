<script setup lang="ts">
import { MAX_LINES } from "@mergemap/review";
import type { FileLines, LineRange } from "@mergemap/review";
import { UiButton } from "@mergemap/ui";
import { computed, onMounted, shallowRef } from "vue";

import { lineName, missing } from "../review/address";
import { citedText } from "../review/places";
import { NotFoundError, NoTextError, RestrictedError } from "../review/provider";

/** One range of one file, so whoever shows it keys it by the range. */
const { path, range, load } = defineProps<{
	/** The file's path on the range's side. */
	path: string;
	range: LineRange;
	load: (range: LineRange) => Promise<FileLines>;
}>();
/** The lines are on the page, or the sentence that takes their place. */
const emit = defineEmits<{ shown: [] }>();

/** How many lines show before the range, and after it. */
const AROUND = 3;

type State =
	| { status: "loading" }
	| { status: "ready"; found: FileLines }
	/** Another try gives the same. */
	| { status: "missing"; message: string }
	| { status: "failed" };
const state = shallowRef<State>({ status: "loading" });

/** What to ask for: the range with the lines around it, or alone when that's more than fits. */
const asked = computed((): LineRange => {
	const { side, startLine, endLine } = range;
	const around = {
		side,
		startLine: Math.max(1, startLine - AROUND),
		endLine: endLine + AROUND,
	};
	return around.endLine - around.startLine < MAX_LINES ? around : range;
});

/** What the lines that were asked for show. The ones around the range can be there without it. */
function stateOf(found: FileLines): State {
	return found.firstLine + found.lines.length > range.startLine
		? { status: "ready", found }
		: noLine();
}
/** Names the line that was cited, and not the first one that was asked for. */
const noLine = (): State => ({
	status: "missing",
	message: missing("line", lineName({ side: range.side, number: range.startLine })),
});
function failureOf(error: unknown): State {
	if (error instanceof NoTextError) {
		return { status: "missing", message: `The text of ${path} isn't in this review.` };
	}
	if (error instanceof RestrictedError) {
		const message = `The text of ${path} is restricted. GitHub doesn't let your account read it.`;
		return { status: "missing", message };
	}
	if (error instanceof NotFoundError) {
		return noLine();
	}
	// oxlint-disable-next-line no-console -- the sentence on the page doesn't say why, and nothing else would.
	console.error(`The lines of ${path} couldn't be loaded.`, error);
	return { status: "failed" };
}
async function show(): Promise<void> {
	state.value = { status: "loading" };
	state.value = await load(asked.value).then(stateOf, failureOf);
	emit("shown");
}
onMounted(show);

const lines = computed(() => {
	if (state.value.status !== "ready") {
		return [];
	}
	const { firstLine, lines: texts } = state.value.found;
	return texts.map((text, index) => {
		const number = firstLine + index;
		return {
			number,
			text: text.replace(/\r?\n$/, ""),
			isCited: number >= range.startLine && number <= range.endLine,
		};
	});
});
/** What a range that is too long to show whole says at its end. */
const cut = computed(() => {
	const last = lines.value.at(-1)?.number;
	return last === undefined || last >= range.endLine
		? undefined
		: `Lines ${range.startLine} to ${last} of ${range.endLine} are shown.`;
});
</script>

<template>
	<section class="cited-lines" aria-label="Cited lines">
		<p class="cited-place"><bdi>{{ path }}</bdi>, {{ citedText(range) }}</p>
		<p v-if="state.status === 'loading'">Loading the lines…</p>
		<p v-else-if="state.status === 'missing'" class="cited-reason" tabindex="-1">
			{{ state.message }}
		</p>
		<div v-else-if="state.status === 'failed'" role="alert">
			<p>These lines couldn't be loaded.</p>
			<UiButton label="Try again" @click="show" />
		</div>
		<template v-else>
			<table class="code">
				<thead class="visually-hidden">
					<tr>
						<th scope="col">Line</th>
						<th scope="col">Code</th>
					</tr>
				</thead>
				<tbody>
					<tr
						v-for="{ number, text, isCited } in lines"
						:key="number"
						:aria-current="isCited ? 'true' : undefined"
						tabindex="-1"
					>
						<td class="code-number">{{ number }}</td>
						<td class="code-text"><code>{{ text }}</code></td>
					</tr>
				</tbody>
			</table>
			<p v-if="cut">{{ cut }}</p>
		</template>
	</section>
</template>

<style>
.cited-lines {
	margin: var(--ui--spacing--md);
	border: 1px solid var(--ui--base--line);
	border-radius: var(--ui--base--radius);
	overflow: hidden;
}

.cited-lines > :is(p, div) {
	padding: var(--ui--spacing--sm) var(--ui--spacing--md);
}

.cited-lines > .cited-place {
	background: var(--ui--base--panel);
	color: var(--ui--base--muted);
	overflow-wrap: anywhere;
}

.cited-lines tr[aria-current] {
	background: var(--ui--base--raised);
	box-shadow: inset 3px 0 0 var(--ui--severity--warning);
}
</style>
