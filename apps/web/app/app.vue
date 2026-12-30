<script setup lang="ts">
import type { RouteLocationNormalizedLoaded } from "vue-router";

import "./style.css";

/** One page serves every address of a review, so moving between tabs keeps the page and its focus. */
const pageKey = (route: RouteLocationNormalizedLoaded) => route.matched.at(-1)?.path ?? route.path;
</script>

<template>
	<!-- Nuxt's own component, the one it resolves without an import. -->
	<NuxtPage :page-key="pageKey" />
</template>
