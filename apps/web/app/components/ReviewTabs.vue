<script setup lang="ts">
import { RouterLink } from "vue-router";

import { tabs, writeAddress } from "../review/address";
import type { Address } from "../review/address";
import { tabDisplay } from "./tabs";

defineProps<{ address: Address; fileCount: number }>();
</script>

<template>
	<nav class="tabs" aria-label="Review">
		<RouterLink
			v-for="tab in tabs"
			:key="tab"
			:to="writeAddress({ ...address, tab })"
			:aria-current="tab === address.tab ? 'page' : undefined"
		>
			<component :is="tabDisplay[tab].icon" :size="16" aria-hidden="true" />
			{{ tabDisplay[tab].label }}
			<small v-if="tab === 'review-changes'">{{ fileCount }}</small>
		</RouterLink>
	</nav>
</template>
