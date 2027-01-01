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
	 * link, and never turns it around. Routes that share a step share its stop, as one object.
	 */
	routes: Array<{ path: ReviewPath; gaps: Array<RouteGap> }>;
	/** The changed files on no route, by path. Finishing every route leaves these. */
	uncovered: Array<string>;
}

/** A file that a stop can be anchored on, with its links to other files. */
interface RouteFile {
	fileId: string;
	/** Its path, or its ID when it has none. */
	name: string;
	blob: string;
	isTest: boolean;
	isChanged: boolean;
	isRemoved: boolean;
	/** The files that a route can follow a link to from here, each once. */
	links: Neighbours;
	/** The ends of the links that a route would follow if the analysis were sure of them. */
	unknown: Neighbours;
	/** The stop a route adds here when it has no test of this file yet: its first unchanged one. */
	unchangedTest?: Stop;
	/** The number of the last walk that reached this file, each way. A set for each walk is slow. */
	lastWalk: { targets: number; sources: number };
	/** Whether a route may have a gap at this file. */
	mayHaveGap: boolean;
	isOnRoute: boolean;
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

/** The files at the other end of a file's links, each list by path. */
interface Neighbours {
	/** The changed files that this one depends on, and the ones that depend on it, tests aside. */
	targets: Array<Neighbour>;
	sources: Array<Neighbour>;
	/** The tests, whichever way the link points. */
	tests: Array<Neighbour>;
}

/** A file on a route. Routes that reach a file over the same link share its stop. */
interface Stop {
	file: RouteFile;
	/** The link that led here, and nothing for the first stop. */
	link?: Link;
	/** What the reason adds after the link. */
	note?: string;
	/** The stop as the contract words it, once a route has it. */
	worded?: ReviewPathStop;
}

/** What every route of a review reads. */
interface Review {
	input: RoutesInput;
	/** Why each file that wasn't analyzed whole wasn't. */
	unanalyzed: Map<string, string>;
	/** The files among those that the change touches, tests aside. */
	unanalyzedChanged: Array<RouteFile>;
	/** The checks that report a finding on each file. */
	checkNames: Map<string, Array<string>>;
}

interface Route {
	first: RouteFile;
	stops: Array<Stop>;
	/** How many of the stops the change touches. */
	size: number;
	/** The number of the walks from the first stop, which `isReached` and `isInCircle` read. */
	walk: number;
	/** The tests on the route that still test one of its stops. */
	counting: ReadonlySet<RouteFile>;
}

const byName = (a: RouteFile, b: RouteFile): number =>
	byCodePoint(a.name, b.name) || byCodePoint(a.fileId, b.fileId);

const isOnHead = ({ edge }: Link): boolean => edge.change !== "removed";

/** Whether a test still tests the file its link joins it to, which only the head can say. */
const isCounting = ({ file, link }: Neighbour): boolean => !file.isRemoved && isOnHead(link);

const noNeighbours = (): Neighbours => ({ targets: [], sources: [], tests: [] });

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
			links: noNeighbours(),
			unknown: noNeighbours(),
			lastWalk: { targets: 0, sources: 0 },
			mayHaveGap: false,
			isOnRoute: false,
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
				links: noNeighbours(),
				unknown: noNeighbours(),
				lastWalk: { targets: 0, sources: 0 },
				mayHaveGap: false,
				isOnRoute: false,
			});
		}
	}
	return found;
}

/** Adds a link to each of its ends that a route can stop at. */
function join(link: Link, side: "links" | "unknown"): void {
	const { from, to } = link;
	if (from.isTest || to.isTest) {
		const [test, file] = from.isTest ? [from, to] : [to, from];
		if (!file.isTest && file.isChanged) {
			file[side].tests.push({ file: test, link });
		}
	} else if (from.isChanged && to.isChanged) {
		from[side].targets.push({ file: to, link });
		to[side].sources.push({ file: from, link });
	}
}

/** Some neighbours by path, each file once, with the first of its links. */
function eachOnce(neighbours: Array<Neighbour>): Array<Neighbour> {
	const seen = new Set<RouteFile>();
	return neighbours
		.filter(({ file }) => !seen.has(file) && seen.add(file))
		.sort((a, b) => byName(a.file, b.file));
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

/** Gives each file its links: the ones a route can follow, and the ones it isn't sure of. */
function linkFiles(edges: Array<RouteEdge>, files: Map<string, RouteFile>): void {
	const links = edges.flatMap((edge): Array<Link> => {
		const from = files.get(edge.sourceFileId);
		const to = edge.target.kind === "file" ? files.get(edge.target.fileId) : undefined;
		return from === undefined || to === undefined || from === to ? [] : [{ edge, from, to }];
	});
	// The first link between two files is the one a route follows: one that the head has, then by ID.
	links.sort(
		(a, b) => Number(isOnHead(b)) - Number(isOnHead(a)) || byCodePoint(a.edge.id, b.edge.id),
	);
	for (const link of links) {
		if (link.edge.status === "resolved") {
			join(link, "links");
		} else if (isOnHead(link)) {
			join(link, "unknown");
		}
	}
	for (const file of files.values()) {
		const { targets, sources, tests } = file.links;
		file.links = {
			targets: eachOnce(targets),
			sources: eachOnce(sources),
			tests: eachOnce(tests),
		};
		for (const list of Object.values(file.unknown)) {
			list.sort((a: Neighbour, b: Neighbour) => byName(a.file, b.file));
		}
		const [first, ...others] = file.links.tests.filter(
			(test) => isCounting(test) && !test.file.isChanged,
		);
		if (first !== undefined) {
			file.unchangedTest = { ...first, note: unchangedNote(file, others.length) };
		}
	}
}

/**
 * Walks breadth first from a file along one side of its links. A file that a walk of the same number
 * reached is never a stop.
 */
function walk(first: RouteFile, side: "targets" | "sources", number: number): Array<Stop> {
	const stops: Array<Stop> = [{ file: first }];
	first.lastWalk[side] = number;
	for (const stop of stops) {
		for (const neighbour of stop.file.links[side]) {
			const { lastWalk } = neighbour.file;
			if (lastWalk[side] !== number) {
				lastWalk[side] = number;
				stops.push(neighbour);
			}
		}
	}
	return stops;
}

/** The number of the first route's walks, after the rounds of `startsOf`. */
const FIRST_ROUTE_WALK = 3;

/** Whether a route that is being built stops at a file, tests aside. */
const isReached = ({ lastWalk }: RouteFile, route: Pick<Route, "walk">): boolean =>
	lastWalk.targets === route.walk;
/** Whether a file is the first stop of a route that is being built, or leads to it and back. */
const isInCircle = ({ lastWalk }: RouteFile, route: Pick<Route, "walk">): boolean =>
	lastWalk.sources === route.walk;

/**
 * The files that no other file leads to, and the first by name of each circle that no file outside
 * it leads to. Its two rounds of walks have the numbers 1 and 2.
 */
function startsOf(files: Array<RouteFile>): Array<RouteFile> {
	const startingFiles = (candidates: Array<RouteFile>, round: number): Array<RouteFile> =>
		candidates.filter((file) => {
			const isStart = file.lastWalk.targets !== round;
			if (isStart) {
				walk(file, "targets", round);
			}
			return isStart;
		});
	// In order, every file is reached from a candidate, but a later one may lead to an earlier one.
	// Backwards, a candidate that a later one leads to is reached first, and drops out.
	return startingFiles(startingFiles([...files].sort(byName), 1).reverse(), 2);
}

/**
 * Puts each test right after its stop, so the files that the stop depends on come after its tests.
 * A changed test is at the first stop it counts for, or else at the first one it's joined to. An
 * unchanged test is only at a stop that no changed test counts for, and only the first by path.
 */
function withTests(walked: Array<Stop>): Array<Stop> {
	if (walked.every(({ file }) => file.links.tests.length === 0)) {
		return walked;
	}
	/** The stop that each test is at. */
	const stopOf = new Map<RouteFile, RouteFile>();
	for (const isWanted of [isCounting, () => true]) {
		for (const { file } of walked) {
			for (const test of file.links.tests) {
				if (test.file.isChanged && !stopOf.has(test.file) && isWanted(test)) {
					stopOf.set(test.file, file);
				}
			}
		}
	}

	const stops: Array<Stop> = [];
	for (const stop of walked) {
		const { links, unchangedTest } = stop.file;
		stops.push(stop);
		for (const test of links.tests) {
			if (test.file.isChanged && stopOf.get(test.file) === stop.file) {
				stops.push(test);
			}
		}
		const isTested = links.tests.some((test) => isCounting(test) && stopOf.has(test.file));
		if (unchangedTest !== undefined && !isTested) {
			stopOf.set(unchangedTest.file, stop.file);
			stops.push(unchangedTest);
		}
	}
	return stops;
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
 * Where a stop points: the first line of its link in the stop's own file, on the head's side if it's
 * there, and the whole file when the link has no line there.
 */
function anchorOf({ file, link }: Stop, comparisonId: string): Anchor {
	const own = (link?.edge.anchors ?? []).filter(({ fileId }) => fileId === file.fileId);
	const lines = own.flatMap((anchor) =>
		anchor.target.kind === "lines" ? [{ anchor, target: anchor.target }] : [],
	);
	const [first] = lines.sort(
		(a, b) =>
			Number(b.target.side === "new") - Number(a.target.side === "new") ||
			a.target.startLine - b.target.startLine,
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

/** The unknown links that a route would have followed from a stop, if they were sure. */
function unknownFrom(
	{ links, unknown }: RouteFile,
	route: Pick<Route, "walk" | "counting">,
): Array<Neighbour> {
	const maybeTests = unknown.tests.filter((test) => !route.counting.has(test.file));
	// A route takes one unchanged test at a stop, and only where no test counts.
	const unchanged = links.tests.some(isCounting)
		? undefined
		: maybeTests.find((test) => !test.file.isChanged)?.file;
	return [
		...unknown.targets.filter(({ file }) => !isReached(file, route)),
		...maybeTests.filter(({ file }) => file.isChanged || file === unchanged),
	];
}

/** What a route can't say for sure: first at each stop, in order, then about the whole route. */
function gapsOf(route: Route, review: Review): Array<RouteGap> {
	const { first, stops, counting } = route;
	const { unanalyzed, checkNames, input } = review;
	const gaps: Array<RouteGap> = [];
	for (const { file } of stops) {
		if (!file.mayHaveGap) {
			continue;
		}
		const { fileId, name, unknown } = file;
		const reason = unanalyzed.get(fileId);
		if (reason !== undefined) {
			const text = `${name} wasn't analyzed whole, so links from it may be missing. ${reason}`;
			gaps.push({ kind: "not-analyzed", fileId, text });
		}
		const into = isInCircle(file, route)
			? unknown.sources.filter((it) => !isInCircle(it.file, route))
			: [];
		// Two links between the same files can read the same.
		const texts = new Set(
			[...unknownFrom(file, route), ...into].map(({ link }) => unknownText(link)),
		);
		for (const text of texts) {
			gaps.push({ kind: "unknown-link", fileId, text });
		}
	}

	if (review.unanalyzedChanged.some((file) => !isReached(file, route))) {
		gaps.push({
			kind: "not-analyzed",
			text: `Some changed files that aren't on this route weren't analyzed whole, so one of them may lead to ${first.name}.`,
		});
	}
	const isChecked = checkNames.size > 0 && stops.some(({ file }) => checkNames.has(file.fileId));
	if (counting.size === 0 && !isChecked) {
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
function routeFrom(first: RouteFile, number: number): Route | undefined {
	const stops = withTests(walk(first, "targets", number));
	// Whatever leads to the first stop is in its circle, or it would be no start.
	walk(first, "sources", number);
	const counting = new Set<RouteFile>();
	let size = 0;
	for (const { file, link } of stops) {
		size += Number(file.isChanged);
		if (file.isTest && link !== undefined && isCounting({ file, link })) {
			counting.add(file);
		}
	}
	const route = { first, stops, size, walk: number, counting };
	return stops.length === 1 && unknownFrom(first, route).length === 0 ? undefined : route;
}

/** A stop as the contract words it. */
function wordedStop(
	{ file, link, note }: Stop,
	firstReason: string,
	{ checkNames, input }: Review,
): ReviewPathStop {
	const checks = (checkNames.get(file.fileId) ?? []).map(
		(name) => `The check “${name}” reports a finding here.`,
	);
	return {
		fileId: file.fileId,
		anchor: anchorOf({ file, link }, input.manifest.comparison.id),
		reason: [
			link === undefined ? firstReason : linkReason(link, file),
			...(note === undefined ? [] : [note]),
			...checks,
		].join(" "),
	};
}

/** A route as the contract words it. */
function pathFrom({ first, stops }: Route, review: Review): ReviewPath {
	const edgeIds: Array<string> = [];
	for (const { link } of stops) {
		if (link !== undefined) {
			edgeIds.push(link.edge.id);
		}
	}
	// A test that leads to the first stop can be on the route, so these sentences leave tests out.
	const firstReason =
		first.links.sources.length > 0
			? "This file and others in the change lead to each other in a circle. Tests aside, the analysis found no other changed file that leads to them."
			: "The change touches this file. Tests aside, the analysis found no other changed file that leads to it.";
	return {
		id: `route_${first.fileId}`,
		question: first.isRemoved
			? `What did the removed ${first.name} lead to?`
			: `What does the change to ${first.name} lead to?`,
		stops: stops.map((stop) => {
			stop.worded ??= wordedStop(stop, firstReason, review);
			return stop.worded;
		}),
		origin: "deterministic",
		edgeIds,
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
	linkFiles(edges, files);
	const changed = [...files.values()].filter(({ isChanged, isTest }) => isChanged && !isTest);
	const unanalyzed = unanalyzedFiles(manifest.coverage);
	for (const file of changed) {
		file.mayHaveGap =
			unanalyzed.has(file.fileId) || Object.values(file.unknown).some((list) => list.length > 0);
	}
	const review: Review = {
		input,
		unanalyzed,
		unanalyzedChanged: changed.filter(({ fileId }) => unanalyzed.has(fileId)),
		checkNames: checksByFile(input),
	};
	const routes = startsOf(changed).flatMap((first, index) => {
		const route = routeFrom(first, FIRST_ROUTE_WALK + index);
		if (route === undefined) {
			return [];
		}
		for (const { file } of route.stops) {
			file.isOnRoute = true;
		}
		// Each is worded before the next route's walk, which takes the files' numbers over.
		return [
			{ first, size: route.size, path: pathFrom(route, review), gaps: gapsOf(route, review) },
		];
	});
	routes.sort((a, b) => b.size - a.size || byName(a.first, b.first));

	return {
		routes: routes.map(({ path, gaps }) => ({ path, gaps })),
		uncovered: manifest.files
			.filter(({ fileId }) => files.get(fileId)?.isOnRoute !== true)
			.sort((a, b) => byCodePoint(nameOf(a), nameOf(b)) || byCodePoint(a.fileId, b.fileId))
			.map(({ fileId }) => fileId),
	};
}
