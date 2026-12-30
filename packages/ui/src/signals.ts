import type { tokens } from "./tokens";

/** What a color means, in words and as a text mark, so it reads with the color removed. */
export interface Signal {
	label: string;
	mark: string;
}

/** Show a signal's label or its mark wherever its color is used. */
export const signals: Record<keyof typeof tokens.severity | "added" | "removed", Signal> = {
	error: { label: "Error", mark: "✕" },
	warning: { label: "Warning", mark: "!" },
	info: { label: "Info", mark: "i" },
	added: { label: "Added", mark: "+" },
	removed: { label: "Removed", mark: "−" },
};
