/**
 * The theme's resolved values, as plain data: a canvas reads them here, and `tokens.css` holds the
 * same values as custom properties. `pnpm run generate` writes that file from this one.
 *
 * The theme is dark. Every text color reaches 4.5:1 on the surfaces it's used on, and `focus.ring`
 * and `base.edge` reach 3:1, which `tests/contrast.test.ts` computes.
 */
export const tokens = {
	/** What the controls sit on, and what they're drawn with. */
	base: {
		page: "#0d1014",
		panel: "#111419",
		raised: "#1c2128",
		/** Divides and outlines what a person can tell apart without it. */
		line: "#343b44",
		/** The edge of a field, which is all that shows where to type. */
		edge: "#6f7b89",
		text: "#f2f5f8",
		muted: "#a2abb9",
		/** The fill of a primary action, dark enough for light text. */
		action: "#0b7a68",
		onAction: "#ffffff",
		radius: "0.5rem",
	},
	focus: {
		ring: "#69ebca",
		width: "2px",
		offset: "2px",
	},
	motion: {
		fast: "120ms",
		slow: "200ms",
		easing: "cubic-bezier(0.2, 0, 0, 1)",
	},
	typography: {
		family: '"Inter Variable", system-ui, sans-serif',
		mono: '"SFMono-Regular", Consolas, "Liberation Mono", monospace',
		small: "0.8125rem",
		body: "0.875rem",
		title: "1.0625rem",
	},
	spacing: {
		xs: "0.25rem",
		sm: "0.5rem",
		md: "0.75rem",
		lg: "1rem",
		xl: "1.5rem",
	},
	added: {
		text: "#b1f5ce",
		surface: "#102e24",
	},
	removed: {
		text: "#ffbac1",
		surface: "#351c26",
	},
	severity: {
		error: "#ff8187",
		warning: "#ffc172",
		info: "#8bbaff",
	},
	/** What the impact map is drawn with. The active ones mark the selection and its connections. */
	terrain: {
		background: "#061113",
		fill: "#07201f",
		contour: "#2a8080",
		contourMajor: "#69dfc8",
		border: "#73cdb5",
		borderActive: "#e2ffa6",
		point: "#beffea",
		pointActive: "#fffff1",
		edge: "#7fdbcc",
		edgeActive: "#adff86",
		/** What the change did to a connection, in the hues of a diff's lines. */
		edgeAdded: "#4be38a",
		edgeRemoved: "#ff8a96",
		edgeEvidence: "#c8a8ff",
	},
} as const;
