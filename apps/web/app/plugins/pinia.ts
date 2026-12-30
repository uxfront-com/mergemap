import { defineNuxtPlugin } from "nuxt/app";
import { createPinia } from "pinia";

export default defineNuxtPlugin(({ vueApp }) => {
	vueApp.use(createPinia());
});
