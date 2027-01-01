<script setup lang="ts">
import { UiButton } from "@mergemap/ui";

import type { SyncItem } from "../review/provider";
import { useSyncStore } from "../stores/sync";
import SyncStatus from "./SyncStatus.vue";

/** Why a group that was confirmed isn't marked after all, and what can be done about it. */
defineProps<{ item: SyncItem }>();
const emit = defineEmits<{ reopen: [] }>();
const sync = useSyncStore();
</script>

<template>
	<div class="group-failure">
		<template v-if="item.isGroupChanged">
			<p>{{ item.reason }}</p>
			<UiButton
				v-if="sync.opensNewest"
				label="Open the group as it is now"
				@click="emit('reopen')"
			/>
		</template>
		<SyncStatus v-else :standing="{ state: item.state, reason: item.reason, item }" />
	</div>
</template>

<style>
.group-failure {
	display: grid;
	justify-items: start;
	gap: var(--ui--spacing--sm);
	padding-inline-start: var(--ui--spacing--sm);
	border-inline-start: 3px solid var(--ui--severity--warning);
}
</style>
