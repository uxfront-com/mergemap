import { format } from "oxfmt";
import { styleframe } from "styleframe";
import { transpile } from "styleframe/transpiler";

import formatConfig from "../../../oxfmt.config";
import { tokens } from "../src/tokens";

const banner =
	"/* Generated from src/tokens.ts by scripts/tokens.ts. Change a token there, then run `pnpm run generate`. */";

/** What a person who asks for less motion gets in place of each duration. */
const reducedDuration = "0.01ms";

/** The content of `src/tokens.css`: one custom property for each token, like `--ui--focus--ring`. */
export async function generateTokens(): Promise<string> {
	const s = styleframe();
	for (const [group, values] of Object.entries(tokens)) {
		for (const [name, value] of Object.entries(values)) {
			s.variable(`ui.${group}.${name}`, value);
		}
	}
	s.selector(":root", { colorScheme: "dark" });
	s.media("(prefers-reduced-motion: reduce)", ({ selector }) => {
		selector(":root", ({ variable }) => {
			variable("ui.motion.fast", reducedDuration);
			variable("ui.motion.slow", reducedDuration);
			return {};
		});
	});
	const { files } = await transpile(s, { type: "css" });
	const css = files.map(({ content }) => content).join("\n");
	const { code, errors } = await format("tokens.css", `${banner}\n\n${css}`, formatConfig);
	if (errors.length > 0) {
		throw new Error(`oxfmt can't format the tokens: ${errors[0]?.message}`);
	}
	return code;
}
