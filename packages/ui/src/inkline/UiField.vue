<script setup lang="ts">
import { computed } from "vue";

import { IField, IInput, ITextarea } from "#inkline";

import { fieldEmits, fieldProps } from "../contracts";
import UiSelect from "../UiSelect.vue";

const props = defineProps(fieldProps);
const emit = defineEmits(fieldEmits);

const value = computed({
	get: () => props.modelValue,
	set: (next) => emit("update:modelValue", next),
});
</script>

<template>
	<IField
		:id="id"
		v-slot="field"
		class="ui-field"
		:label="label"
		:hint="hint"
		:error="error"
		:required="required"
		:disabled="disabled"
	>
		<UiSelect
			v-if="control === 'select'"
			:id="field.id"
			v-model="value"
			:options="options"
			:required="field.required"
			:disabled="field.disabled"
			:aria-describedby="field.ariaDescribedby"
			:aria-invalid="field.ariaInvalid"
		/>
		<component
			:is="control === 'textarea' ? ITextarea : IInput"
			v-else
			:id="field.id"
			v-model:value="value"
			:required="field.required"
			:disabled="field.disabled"
			:aria-describedby="field.ariaDescribedby"
			:aria-invalid="field.ariaInvalid"
		/>
	</IField>
</template>
