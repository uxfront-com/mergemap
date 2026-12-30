import axe from "axe-core";
import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { createApp, h, nextTick, ref } from "vue";
import type { App, VNode } from "vue";

import { UiButton, UiDialog, UiField, UiMenu } from "../src/index";
import type { DialogCloseReason, FieldControl, MenuItem } from "../src/index";
import { tokens } from "../src/tokens";

import "../src/tokens.css";

let app: App | undefined;

function mount(render: () => VNode): void {
	document.documentElement.lang = "en";
	document.documentElement.dataset.theme = "dark";
	document.body.style.background = "var(--ui--base--page)";
	document.body.style.color = "var(--ui--base--text)";
	const host = document.createElement("main");
	document.body.append(host);
	app = createApp({ render });
	app.mount(host);
}

afterEach(() => {
	app?.unmount();
	document.body.replaceChildren();
});

/** The button with this accessible name, menu items left out. */
function button(name: string): HTMLElement {
	const found = [...document.querySelectorAll<HTMLElement>("button:not([role])")].find(
		(element) => (element.getAttribute("aria-label") ?? element.textContent)?.trim() === name,
	);
	if (found === undefined) {
		throw new Error(`No button is named ${name}.`);
	}
	return found;
}

function byId<Found extends HTMLElement>(id: string): Found {
	const found = document.querySelector<Found>(`#${id}`);
	if (found === null) {
		throw new Error(`Nothing has the id ${id}.`);
	}
	return found;
}

const focused = (): string | undefined => document.activeElement?.textContent?.trim();
const isMenuOpen = (): boolean => byId("sort").matches(":popover-open");
const isDialogOpen = (): boolean => byId("decision").matches(":modal");

const items: Array<MenuItem> = [
	{ value: "risk", label: "By risk" },
	{ value: "size", label: "By size", disabled: true },
	{ value: "path", label: "By path" },
];

/** A menu between two buttons, so Tab has somewhere to go. */
function mountMenu(select: (value: string) => void = vi.fn()): void {
	mount(() =>
		h("div", [
			h(UiMenu, { id: "sort", label: "Sort", items, onSelect: select }),
			h(UiButton, { label: "After" }),
		]),
	);
}

/** Opens the menu with the keyboard, and waits for the browser to tell the button. */
async function openMenu(): Promise<void> {
	button("Sort").focus();
	await userEvent.keyboard("{Enter}");
	await vi.waitFor(() => expect(focused()).toBe("By risk"));
	await expect.poll(() => button("Sort").getAttribute("aria-expanded")).toBe("true");
}

/** A dialog and the button that opens it, with a field, a menu and two actions or your content. */
function mountDialog(content?: () => Array<VNode>): Array<DialogCloseReason> {
	const open = ref(false);
	const reasons: Array<DialogCloseReason> = [];
	mount(() =>
		h("div", [
			h(UiButton, { label: "Decide", onClick: () => (open.value = true) }),
			h(
				UiDialog,
				{
					id: "decision",
					title: "Save the decision",
					description: "Everyone on the review sees it.",
					open: open.value,
					onClose: (reason: DialogCloseReason) => {
						reasons.push(reason);
						open.value = false;
					},
				},
				{
					default:
						content ??
						(() => [
							h(UiField, { id: "note", label: "Note" }),
							h(UiMenu, { id: "sort", label: "Sort", items }),
						]),
					actions: content
						? undefined
						: () => [
								h(UiButton, { label: "Cancel", onClick: () => (open.value = false) }),
								h(UiButton, { label: "Save", variant: "primary" }),
							],
				},
			),
		]),
	);
	return reasons;
}

async function openDialog(): Promise<void> {
	button("Decide").focus();
	await userEvent.keyboard("{Enter}");
	await vi.waitFor(() => expect(isDialogOpen()).toBe(true));
}

test("keyboard: a button is pressed with Enter and Space, and a disabled one takes no focus", async () => {
	const press = vi.fn();
	mount(() =>
		h("div", [
			h(UiButton, { label: "Off", disabled: true, onClick: press }),
			h(UiButton, { label: "Mark", pressed: false, onClick: press }),
		]),
	);
	await userEvent.keyboard("{Tab}");
	expect(document.activeElement).toBe(button("Mark"));
	expect(button("Mark").getAttribute("aria-pressed")).toBe("false");
	expect(button("Off").hasAttribute("aria-pressed")).toBe(false);
	await userEvent.keyboard("{Enter}");
	await userEvent.keyboard(" ");
	expect(press).toHaveBeenCalledTimes(2);
	expect(press.mock.lastCall?.[0]).toBeInstanceOf(MouseEvent);
});

test("keyboard: a menu opens, moves between its items and chooses one", async () => {
	const select = vi.fn();
	mountMenu(select);
	await openMenu();
	await userEvent.keyboard("{ArrowDown}");
	expect(focused()).toBe("By size");
	await userEvent.keyboard("{Enter}");
	expect(select).not.toHaveBeenCalled();
	expect(isMenuOpen()).toBe(true);
	await userEvent.keyboard("{ArrowDown}");
	expect(focused()).toBe("By path");
	await userEvent.keyboard("{ArrowDown}");
	expect(focused()).toBe("By risk");
	await userEvent.keyboard("{ArrowUp}");
	expect(focused()).toBe("By path");
	await userEvent.keyboard("{Home}");
	expect(focused()).toBe("By risk");
	await userEvent.keyboard("{End}");
	expect(focused()).toBe("By path");
	await userEvent.keyboard("{Enter}");
	expect(select).toHaveBeenCalledExactlyOnceWith("path");
	expect(isMenuOpen()).toBe(false);
});

test("keyboard: a dialog opens on its first control and asks to close with Escape", async () => {
	const reasons = mountDialog();
	await openDialog();
	expect(document.activeElement).toBe(byId("note"));
	await userEvent.keyboard("{Escape}");
	expect(reasons).toEqual(["escape"]);
	expect(isDialogOpen()).toBe(false);
});

test("keyboard: a field takes text, picks an option and submits its form with Enter", async () => {
	const values = ref({ title: "", status: "open" });
	const submit = vi.fn((event: Event) => event.preventDefault());
	mount(() =>
		h("form", { onSubmit: submit }, [
			h(UiField, {
				id: "title",
				label: "Title",
				modelValue: values.value.title,
				"onUpdate:modelValue": (title: string) => (values.value = { ...values.value, title }),
			}),
			h(UiField, {
				id: "status",
				label: "Status",
				control: "select",
				options: [
					{ value: "open", label: "Open" },
					{ value: "done", label: "Done" },
				],
				modelValue: values.value.status,
				"onUpdate:modelValue": (status: string) => (values.value = { ...values.value, status }),
			}),
			h(UiButton, { label: "Send", type: "submit" }),
		]),
	);
	await userEvent.keyboard("{Tab}Flaky retry{Tab}");
	expect(document.activeElement).toBe(byId("status"));
	// The first letter picks an option with the list closed, on every system.
	await userEvent.keyboard("d");
	expect(values.value).toEqual({ title: "Flaky retry", status: "done" });
	await userEvent.keyboard("{Shift>}{Tab}{/Shift}{Enter}");
	expect(submit).toHaveBeenCalledOnce();
});

test("focus: closing a menu returns to its button, and Tab moves on from it", async () => {
	mountMenu();
	await openMenu();
	await userEvent.keyboard("{Escape}");
	expect(isMenuOpen()).toBe(false);
	expect(document.activeElement).toBe(button("Sort"));
	await openMenu();
	await userEvent.keyboard("{Enter}");
	expect(document.activeElement).toBe(button("Sort"));
	await openMenu();
	await userEvent.keyboard("{Tab}");
	expect(isMenuOpen()).toBe(false);
	expect(document.activeElement).toBe(button("After"));
});

test("focus: Tab stays inside an open dialog, and closing it returns to its opener", async () => {
	mountDialog();
	await openDialog();
	const stops = byId("decision").querySelectorAll("button:not([role]), input").length;
	for (const key of ["{Tab}", "{Shift>}{Tab}{/Shift}"]) {
		const reached = new Set<Element | null>();
		for (let press = 0; press < stops + 2; press++) {
			await userEvent.keyboard(key);
			expect(
				byId("decision").contains(document.activeElement),
				document.activeElement?.tagName,
			).toBe(true);
			reached.add(document.activeElement);
		}
		expect(reached.size).toBe(stops);
	}
	await userEvent.keyboard("{Escape}");
	expect(document.activeElement).toBe(button("Decide"));
});

test("focus: Escape in a dialog's menu closes the menu alone", async () => {
	const reasons = mountDialog();
	await openDialog();
	await openMenu();
	await userEvent.keyboard("{Escape}");
	expect(isMenuOpen()).toBe(false);
	expect(isDialogOpen()).toBe(true);
	expect(reasons).toEqual([]);
	expect(document.activeElement).toBe(button("Sort"));
});

test("focus: a dialog that leaves the page returns focus to its opener", async () => {
	const shown = ref(false);
	mount(() =>
		h("div", [
			h(UiButton, { label: "Decide", onClick: () => (shown.value = true) }),
			shown.value ? h(UiDialog, { id: "decision", title: "Save", open: true }) : undefined,
		]),
	);
	await openDialog();
	shown.value = false;
	await nextTick();
	expect(document.activeElement).toBe(button("Decide"));
});

test("focus: the keyboard reaches a dialog's text when it scrolls", async () => {
	mountDialog(() => [h("p", "A long note. ".repeat(900))]);
	await openDialog();
	const reached: Array<Element | null> = [];
	for (let press = 0; press < 4; press++) {
		await userEvent.keyboard("{Tab}");
		reached.push(document.activeElement);
	}
	const text = byId("decision").querySelector("p:not([id])");
	expect(reached.some((element) => element?.contains(text) === true)).toBe(true);
});

test("dialog: opened again right after it closed, it stays open", async () => {
	const shown = ref(true);
	const reasons: Array<DialogCloseReason> = [];
	mount(() =>
		h(UiDialog, {
			id: "decision",
			title: "Save the decision",
			open: shown.value,
			onClose: (reason: DialogCloseReason) => reasons.push(reason),
		}),
	);
	await vi.waitFor(() => expect(isDialogOpen()).toBe(true));
	shown.value = false;
	await nextTick();
	shown.value = true;
	await nextTick();
	// The browser reports the first closing in a later task, and there's nothing to see once it has.
	await new Promise((resolve) => {
		setTimeout(resolve, 50);
	});
	expect(reasons).toEqual([]);
	expect(isDialogOpen()).toBe(true);
});

test("dialog: it stays open until its caller closes it, and says why it asked", async () => {
	const reasons: Array<DialogCloseReason> = [];
	mount(() =>
		h(
			UiDialog,
			{
				id: "decision",
				title: "Save the decision",
				open: true,
				onClose: (reason: DialogCloseReason) => reasons.push(reason),
			},
			{
				default: () => [
					h("form", { method: "dialog" }, [h(UiButton, { label: "OK", type: "submit" })]),
				],
			},
		),
	);
	await vi.waitFor(() => expect(isDialogOpen()).toBe(true));
	await userEvent.keyboard("{Escape}");
	await userEvent.keyboard("{Escape}");
	await userEvent.click(button("Close"));
	await userEvent.click(button("OK"));
	const dialog = byId("decision");
	const { left, top } = dialog.getBoundingClientRect();
	const outside = { bubbles: true, clientX: left - 1, clientY: top - 1 };
	dialog.dispatchEvent(new MouseEvent("mousedown", outside));
	dialog.dispatchEvent(new MouseEvent("click", outside));
	expect(reasons).toEqual(["escape", "escape", "close-button", "closed", "backdrop"]);
	// Selecting text and letting go outside also clicks the dialog, and isn't a press on its backdrop.
	button("OK").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
	dialog.dispatchEvent(new MouseEvent("click", outside));
	expect(reasons).toHaveLength(5);
	// What the back gesture on Android sends.
	const cancel = new Event("cancel", { cancelable: true });
	dialog.dispatchEvent(cancel);
	expect(cancel.defaultPrevented).toBe(true);
	expect(reasons.at(-1)).toBe("escape");
	expect(isDialogOpen()).toBe(true);
	// Something else closes it, so its caller hears that it's gone.
	byId<HTMLDialogElement>("decision").close();
	await vi.waitFor(() => expect(reasons.slice(5)).toEqual(["escape", "closed"]));
});

const choice = (value: string): VNode =>
	h("label", [h("input", { type: "radio", name: "choice", id: value, value }), value]);

/** An open dialog with a choice between two radios, and a Save button while nothing is chosen. */
function mountChoice(): void {
	mount(() =>
		h(
			UiDialog,
			{ id: "decision", title: "Save the decision", open: true },
			{
				default: () => [
					h("fieldset", [h("legend", "Decision"), choice("approve"), choice("changes")]),
				],
				actions: () => [h(UiButton, { label: "Save", variant: "primary", disabled: true })],
			},
		),
	);
}

test.each([undefined, "approve", "changes"])(
	"focus: Tab stays inside a dialog that ends in a radio group with %s chosen",
	async (chosen) => {
		mountChoice();
		await vi.waitFor(() => expect(isDialogOpen()).toBe(true));
		if (chosen !== undefined) {
			byId<HTMLInputElement>(chosen).checked = true;
		}
		const radios = [byId("approve"), byId("changes")];
		for (const key of ["{Tab}", "{Shift>}{Tab}{/Shift}"]) {
			byId(chosen ?? "approve").focus();
			for (const stop of [[button("Close")], radios, [button("Close")], radios]) {
				await userEvent.keyboard(key);
				expect(stop).toContain(document.activeElement);
			}
		}
	},
);

const radios = (group: string, name: string): Array<VNode> =>
	[1, 2].map((id) => h("input", { type: "radio", name, id: `${group}-${id}` }));

test.each([
	{
		groups: "with another name",
		content: () => [h("form", [...radios("one", "first"), ...radios("two", "second")])],
	},
	{
		groups: "in another form",
		content: () => [h("form", radios("one", "choice")), h("form", radios("two", "choice"))],
	},
])("focus: Tab goes on to a radio group $groups", async ({ content }) => {
	mountDialog(content);
	await openDialog();
	expect(document.activeElement).toBe(byId("one-1"));
	await userEvent.keyboard("{Tab}");
	expect(document.activeElement).toBe(byId("two-1"));
});

test("focus: Tab wraps past a hidden control, and stays where a control handles it", async () => {
	const editor = ref(false);
	mountDialog(() => [
		h("textarea", {
			id: "code",
			onKeydown: (event: KeyboardEvent) => editor.value && event.preventDefault(),
		}),
		h("button", { style: "visibility: hidden" }, "Hidden"),
	]);
	await openDialog();
	await userEvent.keyboard("{Tab}");
	expect(document.activeElement).toBe(button("Close"));
	byId("code").focus();
	editor.value = true;
	await userEvent.keyboard("{Tab}");
	expect(document.activeElement).toBe(byId("code"));
});

test("focus: Tab moves on from editable text in a dialog", async () => {
	mountDialog(() => [
		h("input", { id: "before" }),
		h("div", { id: "editor", contenteditable: "true" }),
		h("input", { id: "after" }),
	]);
	await openDialog();
	byId("editor").focus();
	await userEvent.keyboard("{Tab}");
	expect(document.activeElement).toBe(byId("after"));
});

test("keyboard: a dialog opens on the first control inside a fieldset", async () => {
	mountChoice();
	await vi.waitFor(() => expect(isDialogOpen()).toBe(true));
	expect(document.activeElement).toBe(byId("approve"));
});

test("keyboard: a dialog opens past a hidden input", async () => {
	mountDialog(() => [
		h("form", [h("input", { type: "hidden", name: "id" }), h("input", { id: "first" })]),
	]);
	await openDialog();
	expect(document.activeElement).toBe(byId("first"));
});

test("dialog: a form in a nested dialog answers that dialog alone", async () => {
	const inner = ref(false);
	const asked: Array<string> = [];
	mount(() =>
		h(
			UiDialog,
			{ id: "outer", title: "Outer", open: true, onClose: () => asked.push("outer") },
			() => [
				h("p", "Text"),
				h(
					UiDialog,
					{ id: "decision", title: "Inner", open: inner.value, onClose: () => asked.push("inner") },
					() => [h("form", { method: "dialog" }, [h(UiButton, { label: "OK", type: "submit" })])],
				),
			],
		),
	);
	await vi.waitFor(() => expect(byId("outer").matches(":modal")).toBe(true));
	inner.value = true;
	await vi.waitFor(() => expect(isDialogOpen()).toBe(true));
	button("OK").focus();
	await userEvent.keyboard("{Enter}");
	expect(asked).toEqual(["inner"]);
});

test("dialog: a form in a plain dialog inside doesn't ask to close", async () => {
	const reasons = mountDialog(() => [
		h("dialog", { id: "plain" }, [h("form", { method: "dialog" }, [h("button", "OK")])]),
	]);
	await openDialog();
	byId<HTMLDialogElement>("plain").showModal();
	await userEvent.keyboard("{Enter}");
	expect(byId<HTMLDialogElement>("plain").open).toBe(false);
	expect(reasons).toEqual([]);
});

test("dialog: a form its caller refuses doesn't ask to close", async () => {
	const reasons = mountDialog(() => [
		h("form", { method: "dialog", onSubmit: (event: Event) => event.preventDefault() }, [
			h(UiButton, { label: "OK", type: "submit" }),
		]),
	]);
	await openDialog();
	button("OK").focus();
	await userEvent.keyboard("{Enter}");
	expect(reasons).toEqual([]);
});

test("dialog: a form is read by the method of the button that sends it", async () => {
	const submit = vi.fn((event: Event) => event.preventDefault());
	const reasons = mountDialog(() => [
		h("form", { action: "about:blank" }, [
			h(UiButton, { label: "OK", type: "submit", formmethod: "dialog" }),
		]),
	]);
	await openDialog();
	document.addEventListener("submit", submit, { once: true });
	button("OK").focus();
	await userEvent.keyboard("{Enter}");
	expect(reasons).toEqual(["closed"]);
});

test("dialog: canceling a composition or a file picker inside doesn't ask to close", async () => {
	const reasons = mountDialog();
	await openDialog();
	const escape = { key: "Escape", bubbles: true, cancelable: true, isComposing: true };
	byId("note").dispatchEvent(new KeyboardEvent("keydown", escape));
	byId("note").dispatchEvent(new Event("cancel", { bubbles: true }));
	expect(reasons).toEqual([]);
});

test("keyboard: a textarea takes more than one line", async () => {
	const note = ref("");
	mount(() =>
		h(UiField, {
			id: "note",
			label: "Note",
			control: "textarea",
			modelValue: note.value,
			"onUpdate:modelValue": (value: string) => (note.value = value),
		}),
	);
	await userEvent.keyboard("{Tab}One{Enter}Two");
	expect(note.value).toBe("One\nTwo");
});

test("focus: Shift+Tab closes a menu and stops on its button", async () => {
	mountMenu();
	await openMenu();
	await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
	expect(isMenuOpen()).toBe(false);
	expect(document.activeElement).toBe(button("Sort"));
});

/** A color as the browser computes it, from any CSS color. */
function computed(color: string): string {
	const probe = document.createElement("i");
	probe.style.color = color;
	document.body.append(probe);
	const value = getComputedStyle(probe).color;
	probe.remove();
	return value;
}

test("theme: the controls are drawn with the tokens", () => {
	mount(() =>
		h("div", [
			h(UiButton, { label: "Save", variant: "primary" }),
			h(UiField, { id: "note", label: "Note", error: "Write a note first." }),
		]),
	);
	expect(getComputedStyle(button("Save")).backgroundColor).toBe(computed(tokens.base.action));
	expect(getComputedStyle(byId("note-error")).color).toBe(computed(tokens.severity.error));
});

/** The rules axe-core finds broken, with where. */
async function violations(): Promise<Array<string>> {
	const { violations: found, passes } = await axe.run(document, {
		runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
	});
	expect(passes.map(({ id }) => id)).toContain("color-contrast");
	return found.flatMap(({ id, nodes }) =>
		nodes.map(({ target, failureSummary }) => `${id}: ${target.join(" ")} ${failureSummary}`),
	);
}

const icon = (): Array<VNode> => [h("svg", { viewBox: "0 0 24 24" })];

test("axe: a button in each variant and state", async () => {
	mount(() =>
		h(
			"div",
			(["primary", "secondary", "quiet"] as const).flatMap((variant) => [
				h(UiButton, { label: `${variant} rest`, variant }),
				h(UiButton, { label: `${variant} on`, variant, pressed: true }),
				h(UiButton, { label: `${variant} disabled`, variant, disabled: true }),
				h(UiButton, { label: `${variant} icon`, variant, iconOnly: true }, { icon }),
			]),
		),
	);
	expect(await violations()).toEqual([]);
});

test("axe: a menu closed, open and disabled", async () => {
	mount(() =>
		h("div", [
			h(UiMenu, { id: "sort", label: "Sort", items }),
			h(UiMenu, { id: "filter", label: "Filter", items, disabled: true }),
		]),
	);
	expect(await violations()).toEqual([]);
	await openMenu();
	expect(await violations()).toEqual([]);
});

test("axe: a dialog closed and open", async () => {
	mountDialog();
	expect(await violations()).toEqual([]);
	await openDialog();
	expect(await violations()).toEqual([]);
});

test("axe: a field of each kind at rest, disabled and invalid", async () => {
	const states = {
		rest: { hint: "One line is enough.", required: true },
		disabled: { disabled: true, modelValue: "a" },
		invalid: { hint: "One line is enough.", error: "Write a note first." },
	};
	mount(() =>
		h(
			"div",
			(["text", "textarea", "select"] satisfies Array<FieldControl>).flatMap((control) =>
				Object.entries(states).map(([state, props]) =>
					h(UiField, {
						id: `${control}-${state}`,
						label: `${control} ${state}`,
						control,
						options: [{ value: "a", label: "A" }],
						...props,
					}),
				),
			),
		),
	);
	expect(await violations()).toEqual([]);
	const invalid = byId("text-invalid");
	expect(invalid.getAttribute("aria-invalid")).toBe("true");
	expect(invalid.getAttribute("aria-describedby")).toBe("text-invalid-hint text-invalid-error");
	expect(byId("text-invalid-error").textContent).toBe("Write a note first.");
});

/** The longest transition or animation of any element, in seconds. */
function longestMotion(): number {
	const durations = [...document.querySelectorAll("*")].flatMap((element) =>
		[undefined, "::before", "::after", "::backdrop"].flatMap((part) => {
			const { transitionDuration, animationDuration } = getComputedStyle(element, part);
			return `${transitionDuration},${animationDuration}`.split(",").map(Number.parseFloat);
		}),
	);
	return Math.max(...durations.filter((duration) => !Number.isNaN(duration)));
}

test("motion: nothing moves for longer than 0.01 seconds when a person asks for less", async () => {
	expect(matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(true);
	mountDialog();
	await openDialog();
	await openMenu();
	expect(isMenuOpen()).toBe(true);
	expect(longestMotion()).toBeLessThanOrEqual(0.01);
});
