<script setup lang="ts">
import { CircleCheck, FileCode, Flag } from "@lucide/vue";

/** What a row of the navigator says of a file. */
defineProps<{
	name: string;
	/** A second line: the file's folder, or why it's in the list. */
	detail?: string;
	isMarked: boolean;
	/** How many findings cite it. */
	findings: number;
}>();
</script>

<template>
	<component
		:is="isMarked ? CircleCheck : FileCode"
		class="file-icon"
		:class="{ 'is-marked': isMarked }"
		:size="16"
		aria-hidden="true"
	/>
	<span class="file-text">
		<span class="file-name">{{ name }}</span>
		<small v-if="detail">{{ detail }}</small>
	</span>
	<span v-if="isMarked" class="visually-hidden">, reviewed</span>
	<span v-if="findings > 0" class="file-findings">
		<Flag :size="14" aria-hidden="true" />
		{{ findings
		}}<span class="visually-hidden"> {{ findings === 1 ? "finding" : "findings" }}</span>
	</span>
</template>

<style>
.file-icon {
	flex-shrink: 0;
	color: var(--ui--base--muted);
}

.file-icon.is-marked {
	color: var(--ui--focus--ring);
}

.file-text {
	display: grid;
	flex: 1;
	min-inline-size: 0;
}

.file-text > small {
	color: var(--ui--base--muted);
	font-size: var(--ui--typography--small);
}

.file-name {
	overflow-wrap: anywhere;
}

.file-findings {
	display: inline-flex;
	flex-shrink: 0;
	align-items: center;
	gap: 0.125rem;
	color: var(--ui--severity--warning);
	font-size: var(--ui--typography--small);
}
</style>
