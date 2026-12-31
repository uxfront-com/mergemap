<!-- 🌱 A garden, from seed to sprout. -->
<script>
export const beds = 3;
</script>

<script setup lang="ts">
import { sprout } from "./sprout";

const rows: Array<string> = sprout(beds);
</script>

<template>
	<p v-for="row in rows">{{ row }}</p>
</template>
