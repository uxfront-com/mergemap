<script setup lang="ts">
import type { FieldOption } from "./contracts";

// Not exported from the package: it's the select inside `UiField`, native in both implementations.
defineProps<{ options: ReadonlyArray<FieldOption> }>();
const value = defineModel<string>({ required: true });
</script>

<template>
	<select v-model="value" class="ui-control">
		<option v-for="option in options" :key="option.value" :value="option.value">
			{{ option.label }}
		</option>
	</select>
</template>

<style src="./control.css"></style>
