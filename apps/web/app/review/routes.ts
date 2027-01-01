import type { DependencyEdge, FileChange, ReviewPath, ReviewPathStop } from "@mergemap/contracts";
import { changedEdges, isAtUnchangedLimit } from "@mergemap/graph";
import type { ReviewEdge } from "@mergemap/graph";
import { isOnOtherRevision, routesOf } from "@mergemap/review";
import type { RouteGap } from "@mergemap/review";

import type { FileLine, Selection, View } from "./address";
import { connectionText } from "./map-text";
import { contextOf, ownershipOf } from "./navigator";
import type { Review } from "./provider";

// What Plan shows of a review's routes. `routesOf` decides what is on each one.

/** Adds the routes worked out from a review's own data, after the ones it came with. */
export function withRoutes(review: Review): Review {
	const { manifest, evidence, checks } = review;
	const { routes } = routesOf({
		manifest,
		edges: changedEdges(manifest),
		isAtLimit: isAtUnchangedLimit(manifest),
		evidence,
		checks,
	});
	return {
		...review,
		paths: [...review.paths, ...routes.map(({ path }) => path)],
		gaps: new Map(routes.map(({ path, gaps }) => [path.id, gaps])),
	};
}

/** Where a step of a route opens: at its line, or at its whole file. */
export interface StepPlace {
	pathId: string;
	fileId: string;
	line: FileLine | undefined;
	anchorId: undefined;
}

/**
 * Where a step opens. It always names the line, so a step with none clears the one that was open.
 * One on another revision has no line here, and the diff says so.
 */
export function placeOf(
	files: Array<FileChange>,
	{ id: pathId }: ReviewPath,
	{ fileId, anchor }: ReviewPathStop,
): StepPlace {
	const { target } = anchor;
	const file = files.find((changed) => changed.fileId === fileId);
	const isHere = file === undefined || !isOnOtherRevision(file, anchor);
	const line =
		isHere && target.kind === "lines" ? { side: target.side, number: target.startLine } : undefined;
	return { pathId, fileId, line, anchorId: undefined };
}

/**
 * Which step of a route is open, from 0. A route that stops at a file more than once is at the step
 * with the open line, or else at the first one.
 */
export function stepAt(
	{ stops }: ReviewPath,
	fileId: string | undefined,
	line: FileLine | undefined,
): number | undefined {
	const isAtLine = ({ target }: ReviewPathStop["anchor"]): boolean =>
		target.kind === "lines" && target.side === line?.side && target.startLine === line.number;
	const exact = stops.findIndex((stop) => stop.fileId === fileId && isAtLine(stop.anchor));
	const step = exact === -1 ? stops.findIndex((stop) => stop.fileId === fileId) : exact;
	return step === -1 ? undefined : step;
}

/** Where a view opens a file: in Plan at its step, and with the path or the pattern that holds it. */
export function openingOf(
	view: View,
	review: Review,
	fileId: string,
	open: { pathId?: string; patternId?: string },
): Partial<Selection> {
	const context = contextOf(view, review, fileId, open);
	const path = review.paths.find(({ id }) => id === context.pathId);
	const stop = path?.stops.find((candidate) => candidate.fileId === fileId);
	return path === undefined || stop === undefined
		? { fileId, line: undefined, anchorId: undefined, ...context }
		: placeOf(review.manifest.files, path, stop);
}

/** How far a route is, in changed files. An unchanged one on it has nothing to review. */
export interface RouteProgress {
	done: number;
	total: number;
	/** How many changed files that aren't on the route have no mark. */
	outside: number;
}

export function progressOf(
	files: Array<FileChange>,
	{ stops }: ReviewPath,
	marked: ReadonlySet<string>,
): RouteProgress {
	const onRoute = new Set(stops.map(({ fileId }) => fileId));
	const own = files.filter(({ fileId }) => onRoute.has(fileId));
	const unmarked = files.filter(({ fileId }) => !marked.has(fileId)).length;
	const done = own.filter(({ fileId }) => marked.has(fileId)).length;
	return { done, total: own.length, outside: unmarked - (own.length - done) };
}

export const isFinished = ({ done, total }: RouteProgress): boolean => total > 0 && done === total;

/** What a route can't say for sure at one of its stops. */
export const gapsAt = ({ gaps }: Review, pathId: string, fileId: string): Array<RouteGap> =>
	(gaps?.get(pathId) ?? []).filter((gap) => gap.fileId === fileId);

/** Whether a gap says that the analysis may lack a file that leads to the route. */
const isAboutReview = ({ kind, fileId }: RouteGap): boolean =>
	kind === "not-analyzed" && fileId === undefined;

/** What a whole route can't say for sure, without what `hasUnanalyzed` says once for them all. */
export const gapsOfRoute = ({ gaps }: Review, pathId: string): Array<RouteGap> =>
	(gaps?.get(pathId) ?? []).filter((gap) => gap.fileId === undefined && !isAboutReview(gap));

/** Whether a route may lack a file that leads to it, since a changed file wasn't analyzed whole. */
export const hasUnanalyzed = ({ gaps }: Review): boolean =>
	[...(gaps?.values() ?? [])].some((ofRoute) => ofRoute.some(isAboutReview));

/** A link of a route at one of its stops, as the manifest has it. */
export interface StopLink {
	edge: ReviewEdge;
	/** The link in words, from its source to its target whichever way the reader goes. */
	sentence: string;
	/** Which subsystem depends on which, when the link is sure and joins two of them. */
	dependence?: string;
}

/** The links of a route that start or end at a stop. */
export interface StopLinks {
	/** The link that led here from an earlier stop. */
	led?: StopLink;
	others: Array<StopLink>;
}

const touches = ({ sourceFileId, target }: DependencyEdge, fileId: string): boolean =>
	sourceFileId === fileId || (target.kind === "file" && target.fileId === fileId);

/**
 * Gives the links at any stop of a review's routes.
 *
 * @param names What each file goes by.
 */
export function linksOf(
	{ manifest }: Review,
	names: Map<string, string>,
): (path: ReviewPath, step: number) => StopLinks {
	const edges = new Map(changedEdges(manifest).map((edge) => [edge.id, edge]));
	const subsystems = new Map(manifest.subsystems.map(({ id, name }) => [id, name]));
	const ownership = ownershipOf({
		...manifest,
		files: [...manifest.files, ...manifest.unchangedFiles],
	});
	const ownerOf = new Map(
		ownership.flatMap(({ fileId, state, subsystemIds: [id] }) =>
			state === "single" && id !== undefined ? [[fileId, id] as const] : [],
		),
	);
	const nameOf = (fileId: string): string => names.get(fileId) ?? fileId;

	function dependenceOf({ sourceFileId, target, status, change }: ReviewEdge): string | undefined {
		const from = ownerOf.get(sourceFileId);
		const to = target.kind === "file" ? ownerOf.get(target.fileId) : undefined;
		const isSure = status === "resolved" && change !== "removed";
		return isSure && from !== undefined && to !== undefined && from !== to
			? `${subsystems.get(from)} depends on ${subsystems.get(to)}.`
			: undefined;
	}
	function linkOf(edge: ReviewEdge): StopLink {
		const { sourceFileId, target } = edge;
		const wasFound = target.kind === "file";
		const end = wasFound ? nameOf(target.fileId) : target.reference;
		return {
			edge,
			sentence: `${connectionText(edge, nameOf(sourceFileId), end, wasFound)}.`,
			dependence: dependenceOf(edge),
		};
	}

	return ({ stops, edgeIds }, step) => {
		const fileId = stops[step]?.fileId ?? "";
		const here = [...new Set(edgeIds)].flatMap((id) => {
			const edge = edges.get(id);
			return edge !== undefined && touches(edge, fileId) ? [edge] : [];
		});
		const led = here.find(
			(edge) =>
				edge.id === edgeIds[step - 1] &&
				stops.slice(0, step).some((earlier) => touches(edge, earlier.fileId)),
		);
		return {
			led: led && linkOf(led),
			others: here.flatMap((edge) => (edge === led ? [] : [linkOf(edge)])),
		};
	};
}
