import { createPinia } from "pinia";
import { afterEach, expect, test, vi } from "vitest";

import { useListsStore } from "./lists";

const KEY = "mergemap:show-in-pages";

/** The store of a page that was just opened, on what the browser saved. */
function openOn(saved: Map<string, string>) {
	vi.stubGlobal("localStorage", {
		getItem: (key: string) => saved.get(key) ?? null,
		setItem: (key: string, value: string) => void saved.set(key, value),
	});
	return useListsStore(createPinia());
}

const refuse = () => {
	throw new Error("The storage is blocked.");
};

afterEach(() => {
	vi.unstubAllGlobals();
});

test("a long list has no pages until a reviewer asks for them, and the choice is kept", () => {
	const saved = new Map<string, string>();
	const store = openOn(saved);
	expect(store.showsPages).toBe(false);
	store.showPages(true);
	expect(store.showsPages).toBe(true);
	expect(openOn(saved).showsPages).toBe(true);
	store.showPages(false);
	expect(openOn(saved).showsPages).toBe(false);
});

test.each(["off", "", "true", "ON", "{}"])("a saved %j isn't on", (value) => {
	expect(openOn(new Map([[KEY, value]])).showsPages).toBe(false);
});

test("in a browser that blocks its storage, the choice lasts as long as the page", () => {
	vi.stubGlobal("localStorage", { getItem: refuse, setItem: refuse });
	const store = useListsStore(createPinia());
	expect(store.showsPages).toBe(false);
	store.showPages(true);
	expect(store.showsPages).toBe(true);
});
