<script setup lang="ts">
import { IDialog } from "#inkline";

import { dialogEmits, dialogProps } from "../contracts";
import type { DialogSlots } from "../contracts";
import { keepTabInside } from "../keep-tab-inside";

defineProps(dialogProps);
const emit = defineEmits(dialogEmits);
defineSlots<DialogSlots>();
</script>

<template>
	<IDialog
		:id="id"
		:title="title"
		:description="description"
		:open="open"
		@keydown="keepTabInside"
		@close="(reason) => emit('close', reason === 'action' ? 'closed' : reason)"
	>
		<template v-if="$slots.default" #default><slot /></template>
		<template v-if="$slots.actions" #actions><slot name="actions" /></template>
	</IDialog>
</template>
