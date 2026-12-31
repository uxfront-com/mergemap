<script setup lang="ts">
import type { Evidence } from "@mergemap/contracts";
import { UiButton, UiDialog, UiField } from "@mergemap/ui";
import { computed, ref, watch } from "vue";

import type { ReviewProvider } from "../review/provider";
import type { Decision } from "../stores/work";

const { open, decision, isSaved, isSent, savedWhere } = defineProps<{
	open: boolean;
	/** The decision saved before, which this one replaces. */
	decision?: Decision;
	/** The findings the reviewer hasn't resolved. */
	findings: Array<Evidence>;
	/** How many changed files have no mark. */
	unreviewed: number;
	/** Which commit it's on, like `3 of 7`, when one is open. */
	commit?: string;
	isSaved: boolean;
	/** Whether it's sent to the Mergemap service. */
	isSent: boolean;
	savedWhere: ReviewProvider["savedWhere"];
	/** Why the last try to save this decision failed. The page's own alerts are behind the dialog. */
	problem?: string;
}>();
const emit = defineEmits<{ close: []; save: [kind: Decision["kind"], body: string] }>();

// The dialog starts on the first one, so that's the one a new decision starts with.
const choices: Array<{ kind: Decision["kind"]; label: string }> = [
	{ kind: "comment", label: "Comment" },
	{ kind: "approve", label: "Approve" },
	{ kind: "request-changes", label: "Request changes" },
];

const description = computed(() => {
	const where = isSent
		? "Your decision is sent to Mergemap. "
		: isSaved
			? `Your decision is saved ${savedWhere}. `
			: "";
	return `${where}Nothing is sent to GitHub.`;
});

const kind = ref<Decision["kind"]>(decision?.kind ?? "comment");
const body = ref(decision?.body ?? "");
const error = ref<string>();
// It starts from the saved decision, and follows it for as long as nothing else was typed here. The
// decision is read again whenever anything is synced, which must never take the reviewer's text.
watch(
	[() => decision?.kind ?? "comment", () => decision?.body ?? ""],
	([savedKind, savedBody], [kindBefore, bodyBefore]) => {
		if (kind.value === kindBefore && body.value === bodyBefore) {
			kind.value = savedKind;
			body.value = savedBody;
		}
	},
);
watch([kind, body, () => open], () => (error.value = undefined));

function save(): void {
	if (kind.value !== "approve" && body.value.trim() === "") {
		error.value =
			kind.value === "comment" ? "Write your comment first." : "Say what has to change first.";
		document.getElementById("decision-body")?.focus();
	} else {
		emit("save", kind.value, body.value);
	}
}
</script>

<template>
	<UiDialog
		id="decision-dialog"
		title="Finish review"
		:description="description"
		:open="open"
		@close="emit('close')"
	>
		<div class="decision">
			<p v-if="problem" role="alert">{{ problem }}</p>
			<p v-if="commit">
				This decision is on commit {{ commit }}, and not on the whole pull request.
			</p>
			<p>
				<strong>{{ findings.length }}</strong> open
				{{ findings.length === 1 ? "finding" : "findings" }},
				<strong>{{ unreviewed }}</strong> unreviewed {{ unreviewed === 1 ? "file" : "files" }}
			</p>
			<ul v-if="findings.length > 0">
				<li v-for="{ id, summary } in findings" :key="id">{{ summary }}</li>
			</ul>
			<fieldset>
				<legend>Decision</legend>
				<label v-for="choice in choices" :key="choice.kind">
					<input v-model="kind" type="radio" name="decision" :value="choice.kind" />
					{{ choice.label }}
				</label>
			</fieldset>
			<UiField
				id="decision-body"
				v-model="body"
				control="textarea"
				:label="kind === 'approve' ? 'Comment (optional)' : 'Comment'"
				:required="kind !== 'approve'"
				:error="error"
			/>
		</div>
		<template #actions>
			<UiButton label="Cancel" @click="emit('close')" />
			<UiButton
				:label="decision ? 'Update decision' : 'Save decision'"
				variant="primary"
				@click="save"
			/>
		</template>
	</UiDialog>
</template>

<style>
.decision {
	display: grid;
	gap: var(--ui--spacing--md);
}

.decision > ul {
	margin: 0;
	padding-inline-start: var(--ui--spacing--lg);
	color: var(--ui--base--muted);
	font-size: var(--ui--typography--small);
}

.decision > fieldset {
	display: flex;
	flex-wrap: wrap;
	gap: 0 var(--ui--spacing--lg);
	margin: 0;
	padding: 0;
	border: 0;
}

.decision legend {
	padding: 0;
	font-weight: 500;
}

.decision fieldset > label {
	display: inline-flex;
	align-items: center;
	gap: var(--ui--spacing--sm);
	min-block-size: 2.25rem;
	cursor: pointer;
}

.decision input[type="radio"] {
	inline-size: 1rem;
	block-size: 1rem;
	margin: 0;
	accent-color: var(--ui--focus--ring);
}

@media (pointer: coarse) {
	.decision fieldset > label {
		min-block-size: 2.75rem;
	}
}
</style>
