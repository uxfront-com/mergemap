<script setup lang="ts">
import { UiButton, UiDialog } from "@mergemap/ui";
import { computed, ref } from "vue";

import type { Account } from "../review/provider";
import { counted } from "../review/words";

/** Who is signed in, and the way out. */
const { account } = defineProps<{ account: Account }>();
const viewer = computed(() => account.viewer.value);

/** How much would be deleted, while the page asks whether to. */
const unsent = ref<number>();
const isLeaving = ref(false);
const problem = ref<string>();

async function ask(): Promise<void> {
	problem.value = undefined;
	const counts = await account.unsent();
	const total = counts.reduce((sum, { count }) => sum + count, 0);
	if (total > 0) {
		unsent.value = total;
	} else {
		await leave();
	}
}
async function leave(): Promise<void> {
	if (isLeaving.value) {
		return;
	}
	isLeaving.value = true;
	problem.value = undefined;
	try {
		await account.signOut();
		// Loading the page anew leaves nothing of the account in its memory.
		location.assign("/sign-in");
	} catch (error) {
		problem.value = error instanceof Error ? error.message : String(error);
	} finally {
		isLeaving.value = false;
		unsent.value = undefined;
	}
}
</script>

<template>
	<div v-if="viewer || problem" class="account">
		<template v-if="viewer">
			<span>{{ viewer.name || "Signed in" }}</span>
			<UiButton label="Sign out" variant="quiet" @click="ask" />
		</template>
		<p v-if="problem" role="alert">{{ problem }}</p>
		<!-- A dialog has a header of its own, which can't be inside the page's. -->
		<Teleport to="body">
			<UiDialog
				id="sign-out-dialog"
				title="Sign out and delete unsent work?"
				:description="`Mergemap doesn't have ${counted(unsent ?? 0, 'thing')} you wrote or did yet. Signing out deletes that work from this browser.`"
				:open="unsent !== undefined"
				@close="unsent = undefined"
			>
				<template #actions>
					<UiButton label="Stay signed in" @click="unsent = undefined" />
					<UiButton label="Sign out and delete" variant="primary" @click="leave" />
				</template>
			</UiDialog>
		</Teleport>
	</div>
</template>

<style>
.account {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 0 var(--ui--spacing--sm);
	margin-inline-start: auto;
}
</style>
