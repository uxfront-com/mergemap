import { createPinia } from "pinia";
import { afterEach, expect, test, vi } from "vitest";

import { useMapStore } from "./map";

const KEY = "mergemap:show-test-files";

/** The store of a page that was just opened, on what the browser saved. */
function openOn(saved: Map<string, string>) {
	vi.stubGlobal("localStorage", {
		getItem: (key: string) => saved.get(key) ?? null,
		setItem: (key: string, value: string) => void saved.set(key, value),
	});
	return useMapStore(createPinia());
}

const refuse = () => {
	throw new Error("The storage is blocked.");
};

afterEach(() => {
	vi.unstubAllGlobals();
});

test("the tests are hidden until a reviewer shows them, and the choice is kept", () => {
	const saved = new Map<string, string>();
	const store = openOn(saved);
	expect(store.showsTests).toBe(false);
	store.showTests(true);
	expect(store.showsTests).toBe(true);
	expect(openOn(saved).showsTests).toBe(true);
	store.showTests(false);
	expect(openOn(saved).showsTests).toBe(false);
});

test.each(["off", "", "true", "ON", "{}"])("a saved %j isn't on", (value) => {
	expect(openOn(new Map([[KEY, value]])).showsTests).toBe(false);
});

test("in a browser that blocks its storage, the choice lasts as long as the page", () => {
	vi.stubGlobal("localStorage", { getItem: refuse, setItem: refuse });
	const store = useMapStore(createPinia());
	expect(store.showsTests).toBe(false);
	store.showTests(true);
	expect(store.showsTests).toBe(true);
});
