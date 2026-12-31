<script setup lang="ts">
import { UiButton } from "@mergemap/ui";
import { computed, onMounted, ref } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";

import type { Account } from "../review/provider";
import { signInMessage } from "../review/sign-in";

/** The start of a sign-in, where GitHub also leads back to. */
const { account } = defineProps<{ account: Account }>();
const route = useRoute();
const router = useRouter();

/** Why the last sign-in failed. An address may name two codes, and the first one counts. */
const code = [route.query.error].flat()[0] ?? undefined;
const problem = ref(code === undefined ? undefined : signInMessage(code));
const isStarting = ref(false);
const viewer = computed(() => account.viewer.value);

onMounted(() => {
	const address = account.signIn.arrive(code);
	if (address !== undefined) {
		void router.replace(address);
	}
});

async function start(): Promise<void> {
	if (isStarting.value) {
		return;
	}
	isStarting.value = true;
	problem.value = undefined;
	try {
		await account.signIn.start();
	} catch (error) {
		problem.value = error instanceof Error ? error.message : String(error);
	} finally {
		isStarting.value = false;
	}
}
</script>

<template>
	<main class="page sign-in">
		<h1>Sign in to Mergemap</h1>
		<p v-if="problem" role="alert">{{ problem }}</p>
		<p v-if="viewer && !problem">
			You're signed in as {{ viewer.name || "this account" }}.
			<RouterLink to="/">Go to the start page</RouterLink>.
		</p>
		<p>Mergemap shows a review to people who can read its repository on GitHub.</p>
		<UiButton label="Sign in with GitHub" variant="primary" @click="start" />
	</main>
</template>

<style>
.sign-in {
	justify-items: start;
}
</style>
