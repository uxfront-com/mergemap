import type {
	Anchor,
	CheckRun,
	Coverage,
	DependencyEdge,
	Evidence,
	FileChange,
	ReviewPath,
	ReviewPathStop,
	SnapshotManifest,
} from "@mergemap/contracts";

import { pathOf } from "./comparison";
import { byCodePoint } from "./order";
import { isTestPath } from "./test-path";
import { verbs } from "./trace";

/** An edge with what the change did to it, which `changedEdges` in `@mergemap/graph` works out. */
export interface RouteEdge extends DependencyEdge {
	change:
		| "added"
		| "removed"
		| "kept"
		| "evidence-changed"
		| "head-unknown"
		| "base-unknown"
		| "unstated";
}

/** What routes are worked out from: a live review's own data, with no entry point or test named. */
export interface RoutesInput {
	manifest: Pick<SnapshotManifest, "comparison" | "files" | "unchangedFiles" | "coverage">;
	/** The manifest's edges, from `changedEdges`. */
	edges: Array<RouteEdge>;
	/** Whether the review may lack links between unchanged files, from `isAtUnchangedLimit`. */
	isAtLimit: boolean;
	evidence: Array<Evidence>;
	/** Null when nobody could read them. */
	checks: Array<CheckRun> | null;
}

/** Something a route can't say for sure, in words. */
export interface RouteGap {
	kind: "unknown-link" | "not-analyzed" | "link-limit" | "no-check-found";
	/** The stop the gap is at. Left out when it's about the whole route. */
	fileId?: string;
	text: string;
}

/** The routes through a review's changed files, and the changed files on none of them. */
export interface Routes {
	/**
	 * The routes with the most changed files first. In each `path`, `edgeIds[i - 1]` is the link that
	 * led to `stops[i]` from an earlier stop. So a reader moves over a step either way with that one
	 * link, and never turns it around.
	 */
	routes: Array<{ path: ReviewPath; gaps: Array<RouteGap> }>;
	/** The changed files on no route, by path. Finishing every route leaves these. */
	uncovered: Array<string>;
}

/** A file that a stop can be anchored on. */
interface RouteFile {
	fileId: string;
	/** Its path, or its ID when it has none. */
	name: string;
	blob: string;
	isTest: boolean;
	isChanged: boolean;
	isRemoved: boolean;
}

/** An edge between two files, from the one that depends to the one it depends on. */
interface Link {
	edge: RouteEdge;
	from: RouteFile;
	to: RouteFile;
}

/** A link as one of its two files sees it. */
interface Neighbour {
	file: RouteFile;
	link: Link;
}

type Neighbours = Map<string, Array<Neighbour>>;

interface Stop {
	file: RouteFile;
	/** The link that led here, and nothing for the first stop. */
	link?: Link;
	/** What the reason adds after the link. */
	note?: string;
}

/** A review's links, by the file at one end. Each list is in the order of the other file's path. */
interface LinkMap {
	/** What each changed file depends on, and what depends on it, tests aside. */
	targets: Neighbours;
	sources: Neighbours;
	/** The tests that a link joins to each changed file, whichever way it points. */
	tests: Neighbours;
	/** The same three, for the links that the analysis isn't sure of. */
	unknown: { targets: Neighbours; sources: Neighbours; tests: Neighbours };
}

/** What every route of a review reads. */
interface Review {
	input: RoutesInput;
	/** The changed files a route can walk through, which tests aren't. */
	changed: Array<RouteFile>;
	links: LinkMap;
	/** Why each file that wasn't analyzed whole wasn't. */
	unanalyzed: Map<string, string>;
	/** The checks that report a finding on each file. */
	checkNames: Map<string, Array<string>>;
}

interface Route {
	first: RouteFile;
	stops: Array<Stop>;
	/** The first stop, with every file that leads to it and back. */
	circle: ReadonlySet<string>;
	/** The tests on the route that still test one of its stops. */
	counting: ReadonlySet<string>;
	/** For each stop, the unknown links that the route would have followed from it. */
	unknownAt: Array<Array<Link>>;
}

const byName = (a: RouteFile, b: RouteFile): number =>
	byCodePoint(a.name, b.name) || byCodePoint(a.fileId, b.fileId);

const isOnHead = ({ edge }: Link): boolean => edge.change !== "removed";

/** Whether a test still tests the file its link joins it to, which only the head can say. */
const isCounting = ({ file, link }: Neighbour): boolean => !file.isRemoved && isOnHead(link);

function add(neighbours: Neighbours, { fileId }: RouteFile, neighbour: Neighbour): void {
	const list = neighbours.get(fileId) ?? [];
	list.push(neighbour);
	neighbours.set(fileId, list);
}

/** The name a file goes by: its path, or its ID when it has none. */
const nameOf = (file: FileChange): string => pathOf(file) || file.fileId;

/** Each file of a review that has a blob, by its ID. */
function filesOf({ files, unchangedFiles }: RoutesInput["manifest"]): Map<string, RouteFile> {
	const found = new Map<string, RouteFile>();
	for (const { fileId, path, blob } of unchangedFiles) {
		const isTest = isTestPath(path);
		found.set(fileId, {
			fileId,
			name: path,
			blob,
			isTest,
			isChanged: false,
			isRemoved: false,
		});
	}
	for (const file of files) {
		const blob = file.newBlob ?? file.oldBlob;
		if (blob !== null) {
			found.set(file.fileId, {
				fileId: file.fileId,
				name: nameOf(file),
				blob,
				isTest: isTestPath(pathOf(file)),
				isChanged: true,
				isRemoved: file.status === "removed",
			});
		}
	}
	return found;
}

/** Adds a link to one map of neighbours, at each end that a route can stop at. */
function place(link: Link, { targets, sources, tests }: LinkMap["unknown"]): void {
	const { from, to } = link;
	if (from.isTest || to.isTest) {
		const [test, file] = from.isTest ? [from, to] : [to, from];
		if (!file.isTest && file.isChanged) {
			add(tests, file, { file: test, link });
		}
	} else if (from.isChanged && to.isChanged) {
		add(targets, from, { file: to, link });
		add(sources, to, { file: from, link });
	}
}

const emptyMaps = () => ({
	targets: new Map() as Neighbours,
	sources: new Map() as Neighbours,
	tests: new Map() as Neighbours,
});

/** The links a route can follow, and the ones it would follow if the analysis were sure of them. */
function linksOf(edges: Array<RouteEdge>, files: Map<string, RouteFile>): LinkMap {
	const links = edges.flatMap((edge): Array<Link> => {
		const from = files.get(edge.sourceFileId);
		const to = edge.target.kind === "file" ? files.get(edge.target.fileId) : undefined;
		return from === undefined || to === undefined || from === to ? [] : [{ edge, from, to }];
	});
	// The first link between two files is the one a route follows: one that the head has, then by ID.
	links.sort(
		(a, b) => Number(isOnHead(b)) - Number(isOnHead(a)) || byCodePoint(a.edge.id, b.edge.id),
	);
	const map: LinkMap = { ...emptyMaps(), unknown: emptyMaps() };
	for (const link of links) {
		if (link.edge.status === "resolved") {
			place(link, map);
		} else if (isOnHead(link)) {
			place(link, map.unknown);
		}
	}
	const { targets, sources, tests, unknown } = map;
	for (const neighbours of [targets, sources, tests, ...Object.values(unknown)]) {
		for (const list of neighbours.values()) {
			list.sort((a, b) => byName(a.file, b.file));
		}
	}
	return map;
}

/**
 * Walks breadth first from a file along its neighbours. A file in `reached` is never a stop, and
 * each stop is added to it.
 */
function walk(first: RouteFile, neighbours: Neighbours, reached = new Set<string>()): Array<Stop> {
	const stops: Array<Stop> = [{ file: first }];
	reached.add(first.fileId);
	for (const stop of stops) {
		for (const { file, link } of neighbours.get(stop.file.fileId) ?? []) {
			if (!reached.has(file.fileId)) {
				reached.add(file.fileId);
				stops.push({ file, link });
			}
		}
	}
	return stops;
}

/**
 * The files that no other file leads to, and the first by name of each circle that no file outside
 * it leads to.
 */
function startsOf(files: Array<RouteFile>, { targets }: LinkMap): Array<RouteFile> {
	const startingFiles = (candidates: Array<RouteFile>): Array<RouteFile> => {
		const reached = new Set<string>();
		return candidates.filter((file) => {
			const isReached = reached.has(file.fileId);
			if (!isReached) {
				walk(file, targets, reached);
			}
			return !isReached;
		});
	};
	// In order, every file is reached from a candidate, but a later one may lead to an earlier one.
	// Backwards, a candidate that a later one leads to is reached first, and drops out.
	return startingFiles(startingFiles([...files].sort(byName)).reverse());
}

/** What the reason at an unchanged test adds: why it's there, and how many more there are. */
function unchangedNote(file: RouteFile, others: number): string {
	const alone = "The change leaves this test alone.";
	if (others === 0) {
		return alone;
	}
	const more = others === 1 ? "1 more unchanged test links" : `${others} more unchanged tests link`;
	return `${alone} ${more} to ${file.name}.`;
}

/** The tests of some neighbours, each once, with the link that a route follows to it. */
function eachOnce(neighbours: Array<Neighbour>): Array<Neighbour> {
	const seen = new Set<string>();
	return neighbours.filter(({ file }) => !seen.has(file.fileId) && seen.add(file.fileId));
}

/**
 * Puts each test right after its stop, so the files that the stop depends on come after its tests.
 * A changed test is at the first stop it counts for, or else at the first one it's joined to. An
 * unchanged test is only at a stop that no changed test counts for, and only the first by path.
 */
function withTests(stops: Array<Stop>, { tests }: LinkMap): Array<Stop> {
	const joined = stops.map(({ file }) => eachOnce(tests.get(file.fileId) ?? []));
	const stopOf = new Map<string, number>();
	for (const isWanted of [isCounting, () => true]) {
		for (const [index, neighbours] of joined.entries()) {
			for (const neighbour of neighbours) {
				const { fileId, isChanged } = neighbour.file;
				if (isChanged && !stopOf.has(fileId) && isWanted(neighbour)) {
					stopOf.set(fileId, index);
				}
			}
		}
	}

	return stops.flatMap((stop, index) => {
		const neighbours = joined[index] ?? [];
		const counting = neighbours.filter(isCounting);
		const placed: Array<Stop> = neighbours.filter(({ file }) => stopOf.get(file.fileId) === index);
		const [first] = counting;
		if (
			first !== undefined &&
			counting.every(({ file }) => !file.isChanged && !stopOf.has(file.fileId))
		) {
			stopOf.set(first.file.fileId, index);
			placed.push({ ...first, note: unchangedNote(stop.file, counting.length - 1) });
		}
		return [stop, ...placed];
	});
}

/** The sentence of a link, as the reason at one of its two files says it. */
function linkReason({ edge, from, to }: Link, stop: RouteFile): string {
	const adverbs: Partial<Record<RouteEdge["change"], string>> = {
		added: "now ",
		removed: "no longer ",
	};
	const verb = `${adverbs[edge.change] ?? ""}${verbs[edge.kind]}`;
	return stop === to ? `${from.name} ${verb} this file.` : `This file ${verb} ${to.name}.`;
}

/**
 * Where a stop points: the first line of its link when the link starts in the stop's own file, on
 * the head's side if it's there, and the whole file otherwise.
 */
function anchorOf({ file, link }: Stop, comparisonId: string): Anchor {
	const lines = (link?.from === file ? link.edge.anchors : []).flatMap((anchor) =>
		anchor.target.kind === "lines" ? [{ anchor, target: anchor.target }] : [],
	);
	const [first] = lines.sort(
		(a, b) =>
			Number(b.target.side === "new") - Number(a.target.side === "new") ||
			a.target.startLine - b.target.startLine ||
			a.target.endLine - b.target.endLine,
	);
	return (
		first?.anchor ?? {
			comparisonId,
			fileId: file.fileId,
			blob: file.blob,
			state: "current",
			target: { kind: "file" },
		}
	);
}

/** The names of the checks that report a finding on each file, each once and in order. */
function checksByFile({ evidence, checks }: RoutesInput): Map<string, Array<string>> {
	const findings = new Map(evidence.map(({ id, anchors }) => [id, anchors]));
	const names = new Map<string, Set<string>>();
	for (const { name, evidenceIds } of checks ?? []) {
		for (const { fileId, state } of evidenceIds.flatMap((id) => findings.get(id) ?? [])) {
			if (state === "current") {
				names.set(fileId, (names.get(fileId) ?? new Set()).add(name));
			}
		}
	}
	return new Map([...names].map(([fileId, found]) => [fileId, [...found].sort(byCodePoint)]));
}

/** Why each file that wasn't analyzed whole wasn't, from the coverage record of its own. */
const unanalyzedFiles = (coverage: Array<Coverage>): Map<string, string> =>
	new Map(
		coverage.flatMap(({ scope, capabilities: { semantics } }) =>
			scope.kind === "file" && semantics.status !== "available"
				? [[scope.fileId, semantics.reason] as const]
				: [],
		),
	);

/** The sentence of a link that the analysis isn't sure of. */
function unknownText({ edge, from, to }: Link): string {
	const verb = verbs[edge.kind];
	return edge.change === "head-unknown"
		? `The analysis couldn't tell whether ${from.name} still ${verb} ${to.name}.`
		: `The analysis isn't sure that ${from.name} ${verb} ${to.name}.`;
}

/** The unknown links that the route would have followed from a stop, if they were sure. */
function unknownFrom(
	{ file }: Stop,
	{ tests, unknown }: LinkMap,
	reached: ReadonlySet<string>,
	counting: ReadonlySet<string>,
): Array<Link> {
	const maybeTests = (unknown.tests.get(file.fileId) ?? []).filter(
		(test) => !test.file.isRemoved && !counting.has(test.file.fileId),
	);
	// A route takes one unchanged test at a stop, and only where no test counts.
	const isTested = (tests.get(file.fileId) ?? []).some(isCounting);
	const unchanged = isTested ? undefined : maybeTests.find((test) => !test.file.isChanged)?.file;
	return [
		...(unknown.targets.get(file.fileId) ?? []).filter((it) => !reached.has(it.file.fileId)),
		...maybeTests.filter((test) => test.file.isChanged || test.file === unchanged),
	].map(({ link }) => link);
}

/** What a route can't say for sure: first at each stop, in order, then about the whole route. */
function gapsOf(route: Route, review: Review): Array<RouteGap> {
	const { stops, circle, counting, unknownAt } = route;
	const { links, unanalyzed, checkNames, input } = review;
	const unknownInto = (fileId: string): Array<Link> =>
		circle.has(fileId)
			? (links.unknown.sources.get(fileId) ?? [])
					.filter(({ file }) => !circle.has(file.fileId))
					.map(({ link }) => link)
			: [];
	const gaps = stops.flatMap(({ file: { fileId, name, isTest } }, index): Array<RouteGap> => {
		const reason = isTest ? undefined : unanalyzed.get(fileId);
		// Two links between the same files can read the same.
		const unknown = new Set([...(unknownAt[index] ?? []), ...unknownInto(fileId)].map(unknownText));
		return [
			...(reason === undefined
				? []
				: [
						{
							kind: "not-analyzed" as const,
							fileId,
							text: `${name} wasn't analyzed whole, so links from it may be missing. ${reason}`,
						},
					]),
			...[...unknown].map((text) => ({ kind: "unknown-link" as const, fileId, text })),
		];
	});

	const reached = new Set(stops.map(({ file }) => file.fileId));
	if (review.changed.some(({ fileId }) => unanalyzed.has(fileId) && !reached.has(fileId))) {
		gaps.push({
			kind: "not-analyzed",
			text: `Some changed files that aren't on this route weren't analyzed whole, so one of them may lead to ${route.first.name}.`,
		});
	}
	if (counting.size === 0 && !stops.some(({ file }) => checkNames.has(file.fileId))) {
		gaps.push({
			kind: "no-check-found",
			text:
				input.checks === null
					? "No test was found on this route, and this review's checks couldn't be read."
					: "No test or check was found on this route. There may be one that this review doesn't show.",
		});
		if (input.isAtLimit) {
			gaps.push({
				kind: "link-limit",
				text: "This review holds only some of the links between unchanged files, so a test that reaches this route through one may be missing.",
			});
		}
	}
	return gaps;
}

/** The route from a file, or nothing when it has no link to follow, sure or not. */
function routeFrom(first: RouteFile, { links }: Review): Route | undefined {
	const stops = withTests(walk(first, links.targets), links);
	const reached = new Set(stops.map(({ file }) => file.fileId));
	const counting = new Set(
		stops.flatMap(({ file, link }) =>
			file.isTest && link !== undefined && isCounting({ file, link }) ? [file.fileId] : [],
		),
	);
	const unknownAt = stops.map((stop) => unknownFrom(stop, links, reached, counting));
	if (stops.length === 1 && unknownAt.every((unknown) => unknown.length === 0)) {
		return undefined;
	}
	// Whatever leads to the first stop is in its circle, or it would be no start.
	const circle = new Set(walk(first, links.sources).map(({ file }) => file.fileId));
	return { first, stops, circle, counting, unknownAt };
}

/** How many of a route's stops the change touches. */
const sizeOf = ({ stops }: Route): number => stops.filter(({ file }) => file.isChanged).length;

/** A route as the contract words it. */
function pathFrom({ first, stops, circle }: Route, { checkNames, input }: Review): ReviewPath {
	// A test that leads to the first stop can be on the route, so these sentences leave tests out.
	const firstReason =
		circle.size > 1
			? "This file and others in the change lead to each other in a circle. Tests aside, the analysis found no other changed file that leads to them."
			: "The change touches this file. Tests aside, the analysis found no other changed file that leads to it.";
	return {
		id: `route_${first.fileId}`,
		question: first.isRemoved
			? `What did the removed ${first.name} lead to?`
			: `What does the change to ${first.name} lead to?`,
		stops: stops.map((stop): ReviewPathStop => {
			const { file, link, note } = stop;
			const checks = (checkNames.get(file.fileId) ?? []).map(
				(name) => `The check “${name}” reports a finding here.`,
			);
			return {
				fileId: file.fileId,
				anchor: anchorOf(stop, input.manifest.comparison.id),
				reason: [
					link === undefined ? firstReason : linkReason(link, file),
					...(note === undefined ? [] : [note]),
					...checks,
				].join(" "),
			};
		}),
		origin: "deterministic",
		edgeIds: stops.flatMap(({ link }) => (link === undefined ? [] : [link.edge.id])),
	};
}

/**
 * Works out a review's routes from its own data, the same way for the same review whatever order its
 * records come in. A route starts at a changed file that no other changed file leads to, or in a
 * circle of them. From each stop it takes the changed files that the stop depends on, breadth first,
 * and it ends at the tests it reaches. It follows only links that the analysis resolved, and names
 * in its gaps what it can't say. A file may be on several routes.
 *
 * A test comes right after its stop, before the files that the stop depends on. A check is no stop:
 * the reason at the file it reports a finding on names it.
 *
 * @example
 * const { routes, uncovered } = routesOf({
 * 	manifest,
 * 	edges: changedEdges(manifest),
 * 	isAtLimit: isAtUnchangedLimit(manifest),
 * 	evidence,
 * 	checks,
 * });
 */
export function routesOf(input: RoutesInput): Routes {
	const { manifest, edges } = input;
	const files = filesOf(manifest);
	const review: Review = {
		input,
		changed: [...files.values()].filter(({ isChanged, isTest }) => isChanged && !isTest),
		links: linksOf(edges, files),
		unanalyzed: unanalyzedFiles(manifest.coverage),
		checkNames: checksByFile(input),
	};
	const routes = startsOf(review.changed, review.links)
		.flatMap((first) => routeFrom(first, review) ?? [])
		.sort((a, b) => sizeOf(b) - sizeOf(a) || byName(a.first, b.first));

	const covered = new Set(routes.flatMap(({ stops }) => stops.map(({ file }) => file.fileId)));
	return {
		routes: routes.map((route) => ({
			path: pathFrom(route, review),
			gaps: gapsOf(route, review),
		})),
		uncovered: manifest.files
			.filter(({ fileId }) => !covered.has(fileId))
			.sort((a, b) => byCodePoint(nameOf(a), nameOf(b)) || byCodePoint(a.fileId, b.fileId))
			.map(({ fileId }) => fileId),
	};
}
