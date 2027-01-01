import { create, fromJson, toBinary, toJson } from "@bufbuild/protobuf";
import type { JsonValue, MessageInitShape } from "@bufbuild/protobuf";
import { IndexSchema, PositionEncoding, SymbolRole } from "@scip-code/scip";

// Writes SCIP indexes with the schema that SCIP publishes, so the engine's own reader is held to
// code that isn't ours.

/** An index that a test or a case gives the engine. */
export interface CaseIndex {
	/** The name of its file. */
	name: string;
	/** The revision it says it was made from: the comparison's own, or a commit ID. */
	commit: string;
	/** The index in SCIP's own JSON form. */
	index: JsonValue;
}

/** The bytes of an index, as an indexer would write them. */
export const encodeIndex = (index: JsonValue): Buffer =>
	Buffer.from(toBinary(IndexSchema, fromJson(IndexSchema, index)));

/** A symbol of a made-up project. The file's own symbol has no name. */
const symbolOf = (path: string, name?: string): string =>
	`made npm garden 1.0.0 \`${path}\`/${name === undefined ? "" : `${name}().`}`;

/** Where a name is in a text, in the columns that `scip-typescript` counts. */
function rangesOf(text: string, pattern: RegExp): Array<{ range: Array<number>; name: string }> {
	return text.split("\n").flatMap((line, row) =>
		[...line.matchAll(pattern)].map((match) => {
			const [, name = ""] = match;
			const start = match.index + match[0].indexOf(name);
			return { name, range: [row, start, start + name.length] };
		}),
	);
}

/**
 * What an indexer would say of a small project in TypeScript: each function that a file exports,
 * each import, and each call of an imported name. A call of a function that the file declares itself
 * gets a local symbol, and any other call none.
 */
export function indexOf(files: Record<string, string>): JsonValue {
	type Document = NonNullable<MessageInitShape<typeof IndexSchema>["documents"]>[number];
	const documents = Object.entries(files).map(([path, text]): Document => {
		const importedFrom = new Map<string, string>();
		for (const [, names = "", from = ""] of text.matchAll(/import \{ (.+?) \} from "\.\/(.+?)"/g)) {
			for (const name of names.split(", ")) {
				importedFrom.set(name, `${from}.ts`);
			}
		}
		const definition = SymbolRole.Definition;
		return {
			relativePath: path,
			positionEncoding: PositionEncoding.UTF16CodeUnitOffsetFromLineStart,
			occurrences: [
				{ range: [0, 0, 0], symbol: symbolOf(path), symbolRoles: definition },
				...rangesOf(text, /export function (\w+)/g).map(({ range, name }) => ({
					range,
					symbol: symbolOf(path, name),
					symbolRoles: definition,
				})),
				...rangesOf(text, /("\.\/\w+")/g).map(({ range, name }) => ({
					range,
					symbol: symbolOf(`${name.slice(3, -1)}.ts`),
				})),
				...rangesOf(text, /(?<!function )\b(\w+)\(/g).flatMap(({ range, name }) => {
					const from = importedFrom.get(name);
					if (from !== undefined) {
						return [{ range, symbol: symbolOf(from, name) }];
					}
					return text.includes(`function ${name}(`) ? [{ range, symbol: "local 1" }] : [];
				}),
			],
		};
	});
	return toJson(IndexSchema, create(IndexSchema, { documents }));
}
