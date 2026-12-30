<script setup lang="ts">
import { IButton, IDropdownMenu, IDropdownMenuItem } from "#inkline";

import { menuEmits, menuProps } from "../contracts";

defineProps(menuProps);
const emit = defineEmits(menuEmits);
</script>

<template>
	<div class="ui-menu">
		<IButton
			:id="`${id}-trigger`"
			:label="label"
			:disabled="disabled"
			:popovertarget="id"
			aria-haspopup="menu"
			:aria-controls="id"
		>
			<template #trailing>
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<path d="m6 9 6 6 6-6" stroke-linecap="round" stroke-linejoin="round" />
				</svg>
			</template>
		</IButton>
		<IDropdownMenu :id="id">
			<IDropdownMenuItem
				v-for="item in items"
				:key="item.value"
				:disabled="item.disabled"
				@select="emit('select', item.value)"
			>
				{{ item.label }}
			</IDropdownMenuItem>
		</IDropdownMenu>
	</div>
</template>
