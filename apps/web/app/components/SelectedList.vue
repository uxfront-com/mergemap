<script setup lang="ts">
import { computed } from "vue";

import type { Selected } from "../review/selection";

const { selected } = defineProps<{ selected: Selected }>();

const none = "None selected";

const scope = computed(() => {
	const { file, scope: level, scopeNames } = selected;
	if (file === undefined) {
		return level;
	}
	return `${level}: ${scopeNames.join(", ") || "this file has no owner"}`;
});

const line = computed(() => {
	const target = selected.anchor?.target;
	if (target === undefined) {
		return none;
	}
	if (target.kind === "file") {
		return "The whole file";
	}
	const { startLine, endLine, side } = target;
	const range = startLine === endLine ? `${startLine}` : `${startLine} to ${endLine}`;
	return `${range}, on the ${side} side`;
});
</script>

<template>
	<dl class="selected">
		<dt>File</dt>
		<dd>{{ selected.file?.path ?? none }}</dd>
		<dt>Scope</dt>
		<dd>{{ scope }}</dd>
		<dt>View</dt>
		<dd>{{ selected.view }}</dd>
		<dt>Review path</dt>
		<dd>{{ selected.path?.question ?? none }}</dd>
		<dt>Pattern</dt>
		<dd>{{ selected.pattern?.ruleId ?? none }}</dd>
		<dt>Evidence</dt>
		<dd>{{ selected.anchor?.about ?? none }}</dd>
		<dt>Line</dt>
		<dd>{{ line }}</dd>
	</dl>
</template>
