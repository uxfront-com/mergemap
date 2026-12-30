import type { ExtractPublicPropTypes, PropType, VNode } from "vue";

// Each control's props and events are runtime objects, so both implementations declare the same ones
// and can't drift apart. The types come from them.

/** `primary` is a view's one leading action, and `quiet` shows no edge until it's needed. */
export type ButtonVariant = "primary" | "secondary" | "quiet";

/**
 * A button. It takes the native attributes of a `<button>` too, like `popovertarget`.
 *
 * Keyboard: Enter and Space press it. A disabled button takes no focus.
 */
export const buttonProps = {
	/** Always the accessible name, which an icon-only button hides from view. */
	label: { type: String, required: true },
	variant: { type: String as PropType<ButtonVariant>, default: "secondary" },
	type: { type: String as PropType<"button" | "submit">, default: "button" },
	disabled: { type: Boolean, default: false },
	/** Whether a toggle is on. Unset, the button is no toggle. */
	pressed: { type: Boolean, default: undefined },
	/** Shows only the `icon` slot. */
	iconOnly: { type: Boolean, default: false },
} as const;

export const buttonEmits = {
	click: (event: MouseEvent) => event.type === "click",
};

export interface ButtonSlots {
	/** Drawn before the label, and hidden from assistive technology. */
	icon?: () => Array<VNode>;
}

export type ButtonProps = ExtractPublicPropTypes<typeof buttonProps>;

export interface MenuItem {
	value: string;
	label: string;
	/** Keeps the item in the menu, where the arrows reach it, but choosing it does nothing. */
	disabled?: boolean;
}

/**
 * A button that opens a menu of actions.
 *
 * Keyboard: Enter or Space opens it on its first item. The arrows move between items and wrap around,
 * and Home and End go to the first and the last. Enter or Space chooses an item. Escape closes it.
 * Both return focus to the button. Tab closes it and moves on, and
 * Shift+Tab closes it and stops on the button.
 */
export const menuProps = {
	/** The menu's `id`. The button's is `<id>-trigger`. */
	id: { type: String, required: true },
	/** Names the button and the menu. */
	label: { type: String, required: true },
	items: { type: Array as PropType<ReadonlyArray<MenuItem>>, required: true },
	disabled: { type: Boolean, default: false },
} as const;

export const menuEmits = {
	/** A person chose the item with this value. The menu has closed. */
	select: (value: string) => typeof value === "string",
};

export type MenuProps = ExtractPublicPropTypes<typeof menuProps>;

/** Why a dialog asks to close. `closed` is anything else, like a `<form method="dialog">` inside. */
export type DialogCloseReason = "escape" | "close-button" | "backdrop" | "closed";

/**
 * A modal dialog. It never closes itself: it emits `close`, and the caller sets `open`.
 *
 * Keyboard: opening it moves focus to the first control in its content, then its actions, then its
 * close button. Tab and Shift+Tab stay inside. Escape asks to close, and closing returns focus to
 * what had it before.
 */
export const dialogProps = {
	/** The dialog's `id`. Those of its title and description start with it. */
	id: { type: String, required: true },
	/** The heading, which names the dialog. */
	title: { type: String, required: true },
	/** A sentence on what the dialog is about, read after its title. */
	description: { type: String, default: undefined },
	open: { type: Boolean, default: false },
} as const;

export const dialogEmits = {
	close: (reason: DialogCloseReason) => typeof reason === "string",
};

export interface DialogSlots {
	default?: () => Array<VNode>;
	/** The buttons that answer the dialog, at its end. */
	actions?: () => Array<VNode>;
}

export type DialogProps = ExtractPublicPropTypes<typeof dialogProps>;

export type FieldControl = "text" | "textarea" | "select";

export interface FieldOption {
	value: string;
	label: string;
}

/**
 * A labelled text input, text area or select, with its hint and its error.
 *
 * Keyboard: the native control's own. Enter in a text input submits its form.
 */
export const fieldProps = {
	/** The control's `id`. Those of its hint and error start with it. */
	id: { type: String, required: true },
	label: { type: String, required: true },
	control: { type: String as PropType<FieldControl>, default: "text" },
	/** What a select offers. The other controls ignore it. */
	options: {
		type: Array as PropType<ReadonlyArray<FieldOption>>,
		default: (): ReadonlyArray<FieldOption> => [],
	},
	/** Help a person needs before they fill it in. */
	hint: { type: String, default: undefined },
	/** What's wrong and how to fix it. While it's set, the control is invalid. */
	error: { type: String, default: undefined },
	required: { type: Boolean, default: false },
	disabled: { type: Boolean, default: false },
	modelValue: { type: String, default: "" },
} as const;

export const fieldEmits = {
	"update:modelValue": (value: string) => typeof value === "string",
};

export type FieldProps = ExtractPublicPropTypes<typeof fieldProps>;
