import type { BehaviorChange, BehaviorEntity } from "@mergemap/contracts";
import { byCodePoint } from "@mergemap/graph";

import { INTRO_ID } from "./description";
import { linesText, quoted } from "./descriptions";
import type { DescribedSection, Problem, RevisionDescriptions } from "./descriptions";
import { behaviorChangeIdOf } from "./ids";

/** One section of an owner, as each revision has it. */
export interface DescribedStatement {
	/** Nothing where the revision has no such section, or several. */
	old?: DescribedSection;
	new?: DescribedSection;
	/** Nothing when the wording is the same, or a revision can't tell what it is. */
	change?: BehaviorChange;
}

/** What the descriptions of a comparison add up to. */
export interface Behavior {
	/** The changes are in the order a reviewer reads them, and have no anchors yet. */
	statements: Array<DescribedStatement>;
	/** Each description that isn't used, in one sentence with its path, its revision and why. */
	problems: Array<string>;
}

const SCOPES: Array<BehaviorEntity["kind"]> = ["system", "subsystem", "file"];

const ownerKey = ({ kind, id }: BehaviorEntity): string => JSON.stringify([kind, id]);
const sectionKey = ({ entity, id }: DescribedSection): string =>
	JSON.stringify([entity.kind, entity.id, id]);

/** The same for two revisions that have the same entry with the same thing wrong with it. */
const problemKey = ({ path, blob, tell }: Problem): string =>
	JSON.stringify([path, blob ?? null, tell("")]);

function groupBy<T>(values: Array<T>, keyOf: (value: T) => string): Map<string, Array<T>> {
	const groups = new Map<string, Array<T>>();
	for (const value of values) {
		const group = groups.get(keyOf(value));
		if (group === undefined) {
			groups.set(keyOf(value), [value]);
		} else {
			group.push(value);
		}
	}
	return groups;
}

/** Whether the problems of one revision leave open what it says of an owner. */
function uncertainty(
	{ problems }: RevisionDescriptions,
	other: RevisionDescriptions,
): (entity: BehaviorEntity) => boolean {
	const alsoThere = new Set(other.problems.map(problemKey));
	const owners = new Set<string>();
	let everything = false;
	for (const problem of problems) {
		const { path, named, reach } = problem;
		const known = other.ownersByPath.get(path) ?? [];
		if (named !== undefined) {
			owners.add(ownerKey(named));
		}
		// What was wrong before the change, in the same way, says nothing about the change.
		if (reach === "named" || alsoThere.has(problemKey(problem))) {
			continue;
		}
		if (reach === "path") {
			for (const entity of known) {
				owners.add(ownerKey(entity));
			}
		}
		everything ||= reach === "all" || (named === undefined && known.length === 0);
	}
	return (entity) => everything || owners.has(ownerKey(entity));
}

/** Says which files claim the same section. */
function tellClaims(claims: Array<DescribedSection>, revision: string): string {
	const [{ id, scope, owner } = { id: "", scope: "", owner: "" }] = claims;
	const places = [...groupBy(claims, ({ path }) => path)].map(
		([path, sections]) => `${quoted(path)} at ${linesText(sections.map(({ line }) => line))}`,
	);
	const about = `the ${scope} ${quoted(owner)}`;
	const why =
		id === INTRO_ID
			? `each open with text about ${about}, so none of it is used. Put one under a \`##\` heading`
			: `have the same section of ${about}, so none of them is used. Give one heading its own ID`;
	return `In ${revision}, ${places.join(" and ")} ${why}.`;
}

/** The one section with each key, and the claims of those that have several. */
function indexSections(sections: Array<DescribedSection>) {
	const single = new Map<string, DescribedSection>();
	const claimed = new Map<string, Array<DescribedSection>>();
	for (const [key, claims] of groupBy(sections, sectionKey)) {
		const [first] = claims;
		if (claims.length === 1 && first !== undefined) {
			single.set(key, first);
		} else {
			claimed.set(key, claims);
		}
	}
	return { single, claimed };
}

const scopeOf = (entity?: BehaviorEntity): number => (entity ? SCOPES.indexOf(entity.kind) : -1);

/**
 * Compares the descriptions of both revisions, section by section. Where a revision can't tell
 * what a section says, there's no change for it, so a problem never passes for a removal.
 */
export function compareDescriptions(
	base: RevisionDescriptions,
	head: RevisionDescriptions,
): Behavior {
	const [before, after] = [indexSections(base.sections), indexSections(head.sections)];
	const [isOpenBefore, isOpenAfter] = [uncertainty(base, head), uncertainty(head, base)];

	const statements: Array<DescribedStatement> = [];
	// The head's order first, then what the head doesn't have, in the base's.
	for (const [key, { entity, id }] of new Map([...after.single, ...before.single])) {
		const [old, current] = [before.single.get(key), after.single.get(key)];
		if (
			old?.text === current?.text ||
			(old === undefined && (isOpenBefore(entity) || before.claimed.has(key))) ||
			(current === undefined && (isOpenAfter(entity) || after.claimed.has(key)))
		) {
			statements.push({ old, new: current });
			continue;
		}
		const change: BehaviorChange = {
			id: behaviorChangeIdOf(entity, id),
			entity,
			sectionId: id,
			baseText: old?.text ?? null,
			proposedText: current?.text ?? null,
			origin: "authored",
			evidenceIds: [],
			verification: "unverified",
			anchors: [],
		};
		statements.push({ old, new: current, change });
	}
	const ownerOf = (statement: DescribedStatement): BehaviorEntity | undefined =>
		(statement.new ?? statement.old)?.entity;
	// The sort is stable, so an owner's sections keep the order they have here.
	statements.sort((one, other) => {
		const [a, b] = [ownerOf(one), ownerOf(other)];
		return scopeOf(a) - scopeOf(b) || byCodePoint(a?.id ?? "", b?.id ?? "");
	});

	const tellersOf = ({ problems }: RevisionDescriptions, { claimed }: typeof before) => [
		...problems.map(({ tell }) => tell),
		...[...claimed.values()].map((claims) => (at: string) => tellClaims(claims, at)),
	];
	const [baseTellers, headTellers] = [tellersOf(base, before), tellersOf(head, after)];
	const [inBase, inHead] = [baseTellers, headTellers].map(
		(tellers) => new Set(tellers.map((tell) => tell(""))),
	);
	const sentences = [
		...headTellers.map((tell) =>
			tell(inBase?.has(tell("")) ? "both revisions" : "the head revision"),
		),
		...baseTellers.flatMap((tell) => (inHead?.has(tell("")) ? [] : [tell("the base revision")])),
	];
	return { statements, problems: [...new Set(sentences)] };
}
