<script setup lang="ts">
import { CircleAlert, CircleCheck, Clock, Lock } from "@lucide/vue";
import { UiButton } from "@mergemap/ui";

import { stateWords } from "../review/sync-text";
import { useSyncStore } from "../stores/sync";
import type { Standing } from "../stores/sync";

/** Where one thing stands with the service, and what can be done about it. */
defineProps<{ standing: Standing }>();
const sync = useSyncStore();

const icons = { pending: Clock, synced: CircleCheck, restricted: Lock, failed: CircleAlert };
</script>

<template>
	<div class="sync-status" :data-state="standing.state">
		<p class="sync-state">
			<component :is="icons[standing.state]" :size="14" aria-hidden="true" />
			{{ stateWords[standing.state] }}
		</p>
		<p v-if="standing.reason" class="sync-reason">{{ standing.reason }}</p>
		<UiButton
			v-if="standing.item?.canRetry"
			label="Try again"
			@click="sync.retry(standing.item.id)"
		/>
		<UiButton
			v-if="standing.item?.canDiscard"
			label="Discard"
			variant="quiet"
			@click="sync.discard(standing.item.id)"
		/>
	</div>
</template>

<style>
.sync-status {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: var(--ui--spacing--xs) var(--ui--spacing--sm);
	color: var(--ui--base--muted);
	font-size: var(--ui--typography--small);
}

.sync-state {
	display: inline-flex;
	align-items: center;
	gap: 0.25rem;
	white-space: nowrap;
}

.sync-status:is([data-state="failed"], [data-state="restricted"]) > .sync-state {
	color: var(--ui--severity--warning);
}

.sync-reason {
	color: var(--ui--base--text);
}
</style>
