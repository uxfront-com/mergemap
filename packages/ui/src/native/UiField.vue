<script setup lang="ts">
import { computed } from "vue";

import { fieldEmits, fieldProps } from "../contracts";
import UiSelect from "../UiSelect.vue";

const props = defineProps(fieldProps);
const emit = defineEmits(fieldEmits);

const value = computed({
	get: () => props.modelValue,
	set: (next) => emit("update:modelValue", next),
});

const attributes = computed(() => ({
	id: props.id,
	required: props.required,
	disabled: props.disabled,
	"aria-invalid": props.error ? ("true" as const) : undefined,
	"aria-describedby":
		[props.hint && `${props.id}-hint`, props.error && `${props.id}-error`]
			.filter(Boolean)
			.join(" ") || undefined,
}));
</script>

<template>
	<div class="ui-field ui-field-native">
		<label :for="id">{{ label }}</label>
		<p v-if="hint" :id="`${id}-hint`" class="ui-field-hint">{{ hint }}</p>
		<UiSelect v-if="control === 'select'" v-model="value" v-bind="attributes" :options="options" />
		<textarea
			v-else-if="control === 'textarea'"
			v-model="value"
			class="ui-control"
			v-bind="attributes"
		></textarea>
		<input v-else v-model="value" class="ui-control" type="text" v-bind="attributes" />
		<p v-if="error" :id="`${id}-error`" class="ui-field-error">{{ error }}</p>
	</div>
</template>

<style src="../control.css"></style>

<style>
.ui-field-native {
	display: grid;
	align-content: start;
	gap: var(--ui--spacing--xs);
	color: var(--ui--base--text);
	font-family: var(--ui--typography--family);
	font-size: var(--ui--typography--body);
	line-height: 1.5;
}

.ui-field-native > label {
	font-weight: 500;
}

.ui-field-native > p {
	margin: 0;
	font-size: var(--ui--typography--small);
	overflow-wrap: anywhere;
}

.ui-field-hint {
	color: var(--ui--base--muted);
}

.ui-field-error {
	color: var(--ui--severity--error);
}
</style>
