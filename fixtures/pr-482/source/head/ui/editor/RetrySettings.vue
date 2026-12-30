<script setup lang="ts">
import { defaultMaxAttempts } from "@server/storage/config";
import { computed, ref } from "vue";

import NumberField from "../design-system/NumberField.vue";

const props = defineProps<{ maxAttempts?: number }>();
const emit = defineEmits<{ change: [maxAttempts: number] }>();

const limit = ref(props.maxAttempts ?? defaultMaxAttempts);
const hint = computed(() =>
	limit.value === 1 ? "A failed job is not retried." : `A failed job runs up to ${limit.value} times.`,
);

function update(value: number): void {
	limit.value = value;
	emit("change", value);
}
</script>

<template>
	<NumberField :model-value="limit" label="Attempts" :min="1" :max="10" :hint="hint" @update:model-value="update" />
</template>
