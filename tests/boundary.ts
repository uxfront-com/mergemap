import { readdirSync, readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { parse as parseToml } from "smol-toml";
import { isScalar, LineCounter, parseAllDocuments, visit } from "yaml";

// The boundary is an allow-list of what is public, so no private name, host or path is written here.
// Whatever a rule can't show to be public is a violation.

/** One thing in the tree that a rule can't show to be public. */
export interface Violation {
	rule: "import" | "lockfile" | "source map" | "workflow";
	file: string;
	detail: string;
}

/** The hosts a pnpm-lock.yaml entry may resolve from: the npm registry, and Node's two for its runtime. */
const publicHosts = new Set(["registry.npmjs.org", "nodejs.org", "unofficial-builds.nodejs.org"]);

/** The `source` Cargo.lock gives a crate from crates.io. */
const cratesIo = "registry+https://github.com/rust-lang/crates.io-index";

/** Import aliases a bundler resolves inside the repository, each with no `imports` entry of its own. */
const aliases: Array<string> = [];

/** The stored secrets a workflow may refer to. */
const allowedSecrets = new Set(["GITHUB_TOKEN"]);

/** Folders no rule reads: installed dependencies, caches, Nuxt's generated files and Git's own. */
const skippedFolders = new Set(["node_modules", "target", ".turbo", ".nuxt", ".git"]);

/** The folder a build writes to, which holds no source file. */
const buildOutput = "dist";

const sourceFolders = new Set(["apps", "packages", "crates"]);
const sourceExtensions = new Set([
	".js",
	".mjs",
	".cjs",
	".jsx",
	".ts",
	".mts",
	".cts",
	".tsx",
	".vue",
]);
const dependencyFields = [
	"dependencies",
	"devDependencies",
	"peerDependencies",
	"optionalDependencies",
];
const cargoDependencyTables = ["dependencies", "dev-dependencies", "build-dependencies"];
const cargoPrivateKeys = ["git", "registry", "registry-index"];
const cargoConfigTables = ["registries", "registry", "source"];
const cargoConfigNames = new Set(["config", "config.toml"]);

/** What may sit between two tokens: white space and comments. */
const gap = String.raw`(?:\s|/\*[\s\S]*?\*/|//[^\n]*\n)*`;

/**
 * A static specifier: after `from` or a bare `import`, or the string that opens `import()` or
 * `require()`. No statement starts right after a quote, so an `import` there is the string itself.
 * No specifier starts with what follows a string, so a field's name that ends in `from` is none.
 */
const specifierPattern = new RegExp(
	[
		String.raw`\b(?:from|(?<!["'])import)${gap}["'](?![\s,:;)\]}=])(?<static>[^"'\n]+)["']`,
		String.raw`\b(?:import|require)${gap}\(${gap}(?:"(?<double>[^"\n]+)"|'(?<single>[^'\n]+)'|\x60(?<template>[^\x60$\n]+)\x60)`,
	].join("|"),
	"g",
);

/** The files a build may end with a source map of its own, after `sourceMappingURL=`. */
const mapBearingExtensions = new Set([".js", ".mjs", ".cjs", ".css"]);
const inlineMap = /sourceMappingURL=data:application\/json(?<encoding>[^,]*),(?<data>[^\s'"*]+)/g;

/** An `.npmrc` key that names a registry or holds a credential for one. */
const npmrcPrivateKey = /registry|auth|token|password/i;

/** A `pnpm-workspace.yaml` setting that names a registry. */
const workspaceRegistryKey = /registr/i;

/** The shapes of a credential written out in a file. */
export const credentialShapes = [
	/\bgh[pousr]_[A-Za-z0-9]{36,}/,
	/\bgithub_pat_\w{22,}/,
	/\bnpm_[A-Za-z0-9]{36}\b/,
	/\bAKIA[0-9A-Z]{16}\b/,
	/\bxox[abprs]-[A-Za-z0-9-]{10,}/,
	/-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];

/** A workflow key that holds a credential: an upper-case name with one of these endings, or one of these inputs. */
const credentialKey = /^[A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|KEY)$|^(?:token|password|secret)$/;
const wholeExpression = /^\$\{\{[^}]*\}\}$/;
const secretsReference = /\bsecrets\b(?:\.(?<name>\w+))?/gi;
const urlScheme = /^[a-z][a-z0-9+.-]*:/i;

/** What a JSON, YAML or TOML file holds. */
type Value = string | number | bigint | boolean | Date | null | undefined | Array<Value> | Table;
interface Table {
	[key: string]: Value;
}

interface Tree {
	root: string;
	/** Every file outside the skipped folders, as a path from the root, in order. */
	files: Array<string>;
}

/** A dependency of an importer in pnpm-lock.yaml: the folder that declares it, its name and where it resolves. */
interface Dependency {
	importer: string;
	name: string;
	version: string;
}

interface Lockfile {
	/** Each entry under `packages`, by its key. */
	packages: Table;
	/** Each dependency of each importer. */
	dependencies: Array<Dependency>;
}

const isTable = (value: Value): value is Table =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** A value as a table, which is empty when the value is anything else. */
const table = (value: Value): Table => (isTable(value) ? value : {});

/** A value as a list, which is empty when the value is anything else. */
const list = (value: Value): Array<Value> => (Array.isArray(value) ? value : []);

const readJson = (text: string): Value => JSON.parse(text);

function isInside(folder: string, path: string): boolean {
	const fromFolder = relative(folder, path);
	return fromFolder !== ".." && !fromFolder.startsWith(`..${sep}`) && !isAbsolute(fromFolder);
}

function filesIn(root: string, folder = ""): Array<string> {
	return readdirSync(join(root, folder), { withFileTypes: true })
		.sort((a, b) => a.name.localeCompare(b.name))
		.flatMap((entry) => {
			const path = join(folder, entry.name);
			if (entry.isDirectory()) {
				return skippedFolders.has(entry.name) ? [] : filesIn(root, path);
			}
			return entry.isFile() ? [path] : [];
		});
}

const read = (tree: Tree, file: string): string => readFileSync(join(tree.root, file), "utf8");

/** Reads a file with `parse` and returns what `check` finds in it, or the violation that says it can't be read. */
function checked<T>(
	tree: Tree,
	rule: Violation["rule"],
	file: string,
	parse: (text: string) => T,
	check: (value: T) => Array<Violation>,
): Array<Violation> {
	let value: T;
	try {
		value = parse(read(tree, file));
	} catch (error) {
		const reason = error instanceof Error ? error.message.split("\n", 1)[0] : String(error);
		return [{ rule, file, detail: `can't be read: ${reason}` }];
	}
	return check(value);
}

// Where a name resolves, which rules 1 and 2 share.

function readLockfile(text: string): Lockfile {
	const documents = parseAllDocuments(text).map((document) => table(document.toJS()));
	return {
		packages: Object.assign({}, ...documents.map((document) => table(document.packages))),
		dependencies: documents.flatMap((document) =>
			Object.entries(table(document.importers)).flatMap(([importer, groups]) =>
				Object.values(table(groups)).flatMap((group) =>
					Object.entries(table(group)).map(([name, dependency]) => ({
						importer,
						name,
						version: String(table(dependency).version),
					})),
				),
			),
		),
	};
}

/** Why a `resolution` in pnpm-lock.yaml isn't public, or undefined when it is. */
function resolutionProblem(resolution: Value): string | undefined {
	if (!isTable(resolution)) {
		return "has no resolution";
	}
	if (Array.isArray(resolution.variants)) {
		return resolution.variants
			.map((variant) => resolutionProblem(table(variant).resolution))
			.find((problem) => problem !== undefined);
	}
	const urls = [resolution.tarball, resolution.url].flatMap((url) =>
		url === undefined ? [] : [String(url)],
	);
	if (urls.length === 0) {
		// With no address, only an entry that is nothing but its integrity came from the registry.
		return Object.keys(resolution).join() === "integrity"
			? undefined
			: "isn't from a public registry";
	}
	const foreign = urls.find((url) => !URL.canParse(url) || !publicHosts.has(new URL(url).host));
	return foreign === undefined ? undefined : `resolves from ${foreign}`;
}

/** Why a dependency's `version` in pnpm-lock.yaml isn't public, or undefined when it is. */
function versionProblem(
	tree: Tree,
	lockfile: Lockfile,
	{ importer, name, version }: Dependency,
): string | undefined {
	if (version.startsWith("link:")) {
		return isInside(tree.root, resolve(tree.root, importer, version.slice("link:".length)))
			? undefined
			: `resolves to ${version}, outside the repository`;
	}
	// A registry version may end with the peers it was installed with, like `1.0.0(peer@2.0.0)`.
	const [bare = version] = version.split("(", 1);
	const key = [`${name}@${bare}`, bare].find((candidate) => candidate in lockfile.packages);
	if (key === undefined) {
		return `resolves to ${version}, which pnpm-lock.yaml has no package for`;
	}
	const problem = resolutionProblem(table(lockfile.packages[key]).resolution);
	return problem === undefined ? undefined : `resolves to ${key}, which ${problem}`;
}

// Rule 1: imports.

/** Every target under an `imports` entry, whatever its conditions. */
function leaves(target: Value): Array<string> {
	if (typeof target === "string") {
		return [target];
	}
	return Object.values(table(target)).flatMap(leaves);
}

/** The targets `imports` in a package.json gives a `#` specifier. */
function subpathTargets(imports: Value, specifier: string): Array<string> {
	for (const [key, target] of Object.entries(table(imports))) {
		const [prefix = "", suffix] = key.split("*");
		if (suffix === undefined) {
			if (key === specifier) {
				return leaves(target);
			}
		} else if (
			specifier.length >= prefix.length + suffix.length &&
			specifier.startsWith(prefix) &&
			specifier.endsWith(suffix)
		) {
			const matched = specifier.slice(prefix.length, specifier.length - suffix.length);
			return leaves(target).map((leaf) => leaf.replaceAll("*", matched));
		}
	}
	return [];
}

function packageName(specifier: string): string {
	const [first = "", second = ""] = specifier.split("/");
	return first.startsWith("@") ? `${first}/${second}` : first;
}

/** The folder of the nearest package.json at or above a file. */
function packageFolder(tree: Tree, file: string): string {
	const folder = dirname(file);
	return folder === "." || tree.files.includes(join(folder, "package.json"))
		? folder
		: packageFolder(tree, folder);
}

/** Why a specifier in a file isn't public, or undefined when it is. */
function specifierProblem(
	tree: Tree,
	lockfile: Lockfile,
	file: string,
	specifier: string,
): string | undefined {
	if (isBuiltin(specifier)) {
		return undefined;
	}
	if (specifier.startsWith(".") || isAbsolute(specifier)) {
		return isInside(tree.root, resolve(tree.root, dirname(file), specifier))
			? undefined
			: "leaves the repository";
	}
	const folder = packageFolder(tree, file);
	const manifestFile = join(folder, "package.json");
	const manifest = table(readJson(read(tree, manifestFile)));
	if (specifier.startsWith("#")) {
		const targets = subpathTargets(manifest.imports, specifier);
		if (targets.length === 0) {
			return `has no entry in the imports of ${manifestFile}`;
		}
		return targets
			.map((target) => {
				if (target.startsWith("#")) {
					return `points at ${target}, another subpath import`;
				}
				if (target.startsWith("./")) {
					const inside = isInside(join(tree.root, folder), resolve(tree.root, folder, target));
					return inside ? undefined : `points at ${target}, outside its package`;
				}
				const problem = specifierProblem(tree, lockfile, file, target);
				return problem === undefined ? undefined : `points at ${target}, which ${problem}`;
			})
			.find((problem) => problem !== undefined);
	}
	if (aliases.some((alias) => specifier === alias || specifier.startsWith(`${alias}/`))) {
		return undefined;
	}
	const name = packageName(specifier);
	if (name === manifest.name) {
		return undefined;
	}
	if (!dependencyFields.some((field) => name in table(manifest[field]))) {
		return `isn't a dependency in ${manifestFile}`;
	}
	const dependency = lockfile.dependencies.find(
		(candidate) => candidate.importer === folder && candidate.name === name,
	);
	return dependency === undefined
		? "is declared, and pnpm-lock.yaml resolves it nowhere"
		: versionProblem(tree, lockfile, dependency);
}

function specifiersIn(text: string): Array<string> {
	return [...text.matchAll(specifierPattern)].flatMap((match) =>
		Object.values(match.groups ?? {}).filter((specifier) => specifier !== undefined),
	);
}

/** Each dependency table of a Cargo.toml, the ones under `target.<platform>` included. */
function cargoDependencies(manifest: Table): Array<Table> {
	return [manifest, ...Object.values(table(manifest.target)).map(table)].flatMap((tables) =>
		cargoDependencyTables.map((name) => table(tables[name])),
	);
}

// A `use` line can't be told from a local module without the compiler, so the manifest stands in
// for it. A crate no manifest declares already fails `cargo test`.
function cargoManifestViolations(tree: Tree, file: string): Array<Violation> {
	return checked(tree, "import", file, parseToml, (manifest) =>
		cargoDependencies(manifest)
			.flatMap((dependencies) => Object.entries(dependencies))
			.flatMap(([name, entry]) => {
				const { path, ...keys } = table(entry);
				const privateKey = cargoPrivateKeys.find((key) => key in keys);
				if (privateKey !== undefined) {
					return [`${name} sets ${privateKey}, so it isn't from crates.io`];
				}
				const outside =
					path !== undefined &&
					!isInside(tree.root, resolve(tree.root, dirname(file), String(path)));
				return outside ? [`${name} has the path ${String(path)}, outside the repository`] : [];
			})
			.map((detail) => ({ rule: "import", file, detail })),
	);
}

function importViolations(tree: Tree, lockfile: Lockfile): Array<Violation> {
	return tree.files
		.filter((file) => sourceFolders.has(file.split(sep, 1)[0] ?? ""))
		.flatMap((file): Array<Violation> => {
			if (basename(file) === "Cargo.toml") {
				return cargoManifestViolations(tree, file);
			}
			if (!sourceExtensions.has(extname(file)) || file.split(sep).includes(buildOutput)) {
				return [];
			}
			return specifiersIn(read(tree, file)).flatMap((specifier) => {
				const problem = specifierProblem(tree, lockfile, file, specifier);
				return problem === undefined
					? []
					: [{ rule: "import", file, detail: `${specifier} ${problem}` }];
			});
		});
}

// Rule 2: lockfiles and registry settings.

const lockfileViolation = (file: string, detail: string): Violation => ({
	rule: "lockfile",
	file,
	detail,
});

function pnpmLockViolations(tree: Tree, lockfile: Lockfile): Array<string> {
	return [
		...Object.entries(lockfile.packages).flatMap(([key, entry]) => {
			const problem = resolutionProblem(table(entry).resolution);
			return problem === undefined ? [] : [`${key} ${problem}`];
		}),
		...lockfile.dependencies.flatMap((dependency) => {
			const problem = versionProblem(tree, lockfile, dependency);
			return problem === undefined
				? []
				: [`${dependency.name} in ${dependency.importer} ${problem}`];
		}),
	];
}

/** The names of the crates under `crates/`. Rule 1 reports a manifest that can't be read. */
function crateNames(tree: Tree): Array<Value> {
	return tree.files
		.filter((file) => file.startsWith(`crates${sep}`) && basename(file) === "Cargo.toml")
		.flatMap((file) => {
			try {
				return [table(parseToml(read(tree, file)).package).name];
			} catch {
				return [];
			}
		});
}

function cargoLockViolations(tree: Tree, lock: Table): Array<string> {
	const crates = crateNames(tree);
	return list(lock.package).flatMap((entry) => {
		const { name, version, source } = table(entry);
		if (source === undefined) {
			return crates.includes(name)
				? []
				: [`${String(name)} ${String(version)} has no source and no manifest under crates/`];
		}
		return source === cratesIo
			? []
			: [`${String(name)} ${String(version)} resolves from ${String(source)}`];
	});
}

function npmrcKeys(text: string): Array<string> {
	return text
		.split("\n")
		.map((line) => line.trim())
		.flatMap((line) =>
			line === "" || line.startsWith("#") || line.startsWith(";")
				? []
				: [line.split("=", 1)[0]?.trim() ?? ""],
		);
}

// A scoped registry leaves no trace in pnpm-lock.yaml, so the settings that name one fail too.
/** The keys in a file that set a registry or a credential for one. */
function privateSettings(tree: Tree, file: string): Array<string> {
	if (basename(file) === ".npmrc") {
		return npmrcKeys(read(tree, file)).filter((key) => npmrcPrivateKey.test(key));
	}
	if (file === "pnpm-workspace.yaml") {
		return parseAllDocuments(read(tree, file))
			.flatMap((document) => Object.keys(table(document.toJS())))
			.filter((key) => workspaceRegistryKey.test(key));
	}
	return [];
}

const isCargoConfig = (file: string): boolean =>
	basename(dirname(file)) === ".cargo" && cargoConfigNames.has(basename(file));

function lockfileViolations(tree: Tree, lockfile: Lockfile): Array<Violation> {
	return [
		...pnpmLockViolations(tree, lockfile).map((detail) =>
			lockfileViolation("pnpm-lock.yaml", detail),
		),
		...checked(tree, "lockfile", "Cargo.lock", parseToml, (lock) =>
			cargoLockViolations(tree, lock).map((detail) => lockfileViolation("Cargo.lock", detail)),
		),
		...tree.files.flatMap((file) =>
			privateSettings(tree, file).map((key) => lockfileViolation(file, `sets ${key}`)),
		),
		...tree.files
			.filter(isCargoConfig)
			.flatMap((file) =>
				checked(tree, "lockfile", file, parseToml, (config) =>
					cargoConfigTables.flatMap((name) =>
						name in config ? [lockfileViolation(file, `sets [${name}]`)] : [],
					),
				),
			),
	];
}

// Rule 3: source maps.

/** The sources a source map names, each resolved against its `sourceRoot`. */
function mapSources(map: Value): Array<string> {
	const { sources, sourceRoot, sections } = table(map);
	const root = typeof sourceRoot === "string" ? sourceRoot : "";
	return [
		...list(sources).flatMap((source) => {
			if (typeof source !== "string") {
				return [];
			}
			const whole = root === "" || urlScheme.test(source) || isAbsolute(source);
			return [whole ? source : join(root, source)];
		}),
		...list(sections).flatMap((section) => mapSources(table(section).map)),
	];
}

/** The source maps a file holds: itself when it is one, and each one written inline in it. */
function mapsIn(file: string, text: string): Array<Value> {
	if (extname(file) === ".map") {
		return [readJson(text)];
	}
	return [...text.matchAll(inlineMap)].map((match) => {
		const { encoding = "", data = "" } = match.groups ?? {};
		return readJson(
			encoding.endsWith(";base64")
				? Buffer.from(data, "base64").toString("utf8")
				: decodeURIComponent(data),
		);
	});
}

function sourceMapViolations(tree: Tree): Array<Violation> {
	return tree.files
		.filter((file) => extname(file) === ".map" || mapBearingExtensions.has(extname(file)))
		.flatMap((file) =>
			checked(
				tree,
				"source map",
				file,
				(text) => mapsIn(file, text).flatMap(mapSources),
				(sources) =>
					sources.flatMap((source): Array<Violation> => {
						const inside =
							!urlScheme.test(source) &&
							isInside(tree.root, resolve(tree.root, dirname(file), source));
						return inside
							? []
							: [
									{
										rule: "source map",
										file,
										detail: `names ${source}, outside the repository`,
									},
								];
					}),
			),
		);
}

// Rule 4: workflows.

/** A workflow's lines, and the credential key on each line that gives one a literal value. */
interface Workflow {
	lines: Array<string>;
	literalKeys: Map<number, string>;
}

// The keys come from the parsed file, so a flow mapping, a quoted key and a value on the next
// line read the same as `KEY: value`.
function readWorkflow(text: string): Workflow {
	const lineCounter = new LineCounter();
	const literalKeys = new Map<number, string>();
	for (const document of parseAllDocuments(text, { lineCounter })) {
		const [error] = document.errors;
		if (error !== undefined) {
			throw error;
		}
		visit(document, {
			Pair(_, { key, value }) {
				if (!isScalar(key) || !isScalar(value) || !key.range || value.value === null) {
					return;
				}
				const name = String(key.value);
				if (credentialKey.test(name) && !wholeExpression.test(String(value.value).trim())) {
					literalKeys.set(lineCounter.linePos(key.range[0]).line, name);
				}
			},
		});
	}
	return { lines: text.split("\n"), literalKeys };
}

/** What a workflow line holds that it may not, without the value. */
function workflowLineProblems(line: string, literalKey: string | undefined): Array<string> {
	const problems: Array<string> = [];
	if (credentialShapes.some((shape) => shape.test(line))) {
		problems.push("holds a credential");
	} else if (literalKey !== undefined) {
		problems.push(`gives ${literalKey} a literal value`);
	}
	const names = [...line.matchAll(secretsReference)].map((reference) => reference.groups?.name);
	if (names.some((name) => !allowedSecrets.has(name?.toUpperCase() ?? ""))) {
		problems.push("refers to a stored secret");
	}
	return problems;
}

function workflowViolations(tree: Tree): Array<Violation> {
	return tree.files
		.filter((file) => dirname(file) === join(".github", "workflows"))
		.flatMap((file) =>
			checked(tree, "workflow", file, readWorkflow, ({ lines, literalKeys }) =>
				lines.flatMap((line, index) =>
					workflowLineProblems(line, literalKeys.get(index + 1)).map((detail) => ({
						rule: "workflow",
						file: `${file}:${index + 1}`,
						detail,
					})),
				),
			),
		);
}

/** Everything under `root` that the four rules can't show to be public. */
export function violations(root: string): Array<Violation> {
	const tree: Tree = { root, files: filesIn(root) };
	return checked(tree, "lockfile", "pnpm-lock.yaml", readLockfile, (lockfile) => [
		...importViolations(tree, lockfile),
		...lockfileViolations(tree, lockfile),
		...sourceMapViolations(tree),
		...workflowViolations(tree),
	]);
}
