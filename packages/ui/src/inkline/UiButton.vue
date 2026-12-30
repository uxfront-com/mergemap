<script setup lang="ts">
import { IButton } from "#inkline";

import { buttonEmits, buttonProps } from "../contracts";
import type { ButtonSlots } from "../contracts";

defineProps(buttonProps);
const emit = defineEmits(buttonEmits);
defineSlots<ButtonSlots>();

const looks = {
	primary: { color: "primary", variant: "solid" },
	secondary: { color: "neutral", variant: "solid" },
	quiet: { color: "neutral", variant: "ghost" },
} as const;

// IButton's own `click` carries no event, so this listens on its element instead.
const listeners = { onClickCapture: (event: MouseEvent) => emit("click", event) };
</script>

<template>
	<IButton
		v-bind="{ ...looks[variant], ...listeners }"
		:label="label"
		:type="type"
		:disabled="disabled"
		:aria-pressed="pressed"
		:icon-only="iconOnly"
	>
		<template v-if="$slots.icon" #leading><slot name="icon" /></template>
	</IButton>
</template>
