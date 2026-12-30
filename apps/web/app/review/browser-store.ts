import { validate } from "@mergemap/contracts";
import type { Anchor, ReviewMark } from "@mergemap/contracts";
import { checkAnchor } from "@mergemap/review";
import type { MarkScope, MarkStore } from "@mergemap/review";
import { ref } from "vue";
import type { Ref } from "vue";

import type { Notes } from "./provider";

/** Where a reviewer's notes are kept. */
export interface NoteStore {
	read(scope: MarkScope): Promise<Notes>;
	/** Changes the notes as they are now, and returns them. No other change runs in between. */
	update(scope: MarkScope, change: (notes: Notes) => Notes): Promise<Notes>;
}

/** The marks and the notes this browser keeps. */
export interface BrowserStore {
	readonly marks: MarkStore;
	readonly notes: NoteStore;
	/** False once this browser refused to read or write saved work. */
	readonly saving: Readonly<Ref<boolean>>;
}

/** Runs work while nothing else holds the same name. */
export type Lock = <T>(name: string, work: () => Promise<T>) => Promise<T>;

/** The part of a browser's Web Locks this module uses. */
export interface Locks {
	request<T>(name: string, work: () => Promise<T>): Promise<T>;
}

/** A lock that holds in this page only: every work runs one after another. */
function pageLock(): Lock {
	let last: Promise<unknown> = Promise.resolve();
	return (_, work) => {
		const next = last.then(work);
		last = next.catch(() => undefined);
		return next;
	};
}

/**
 * A lock every tab of the app shares. A browser with no Web Locks, or one that refuses them to
 * this page, gets a lock that holds in the page.
 */
export function browserLock(locks: Locks | undefined): Lock {
	const inPage = pageLock();
	if (locks === undefined) {
		return inPage;
	}
	return async (name, work) => {
		let started = false;
		try {
			return await locks.request(name, () => {
				started = true;
				return work();
			});
		} catch (error) {
			if (started) {
				throw error;
			}
			return inPage(name, work);
		}
	};
}

/** The version of the saved text's format, in every key. */
const formatVersion = 1;

/** Any value of a JSON text. */
type Json = null | boolean | number | string | Array<Json> | { [key: string]: Json };

/** A document that may be a `T`, with every field still to check. */
type Unchecked<T> = { [Field in keyof T]?: Json };

/** One kind of saved work: its name in a key, how to check it, and what a scope starts from. */
interface Kind<T> {
	name: "marks" | "notes";
	/** Whether a parsed text is a `T`. */
	accepts(document: Json): boolean;
	start(scope: MarkScope): T;
}

const isMarks = (document: Json): boolean =>
	Array.isArray(document) && document.every((mark) => validate("review-mark", mark).ok);

/** The fields of a document that may be a `T`, or nothing when it isn't an object. */
const fieldsOf = <T>(document: Json | undefined): Unchecked<T> | undefined =>
	typeof document === "object" && document !== null && !Array.isArray(document)
		? (document as Unchecked<T>)
		: undefined;

const hasTexts = <T>(value: Unchecked<T>, fields: Array<keyof T>): boolean =>
	fields.every((field) => typeof value[field] === "string");

/** Whether a value is a list of things on an anchor, each with these texts. */
const areAnchored = <T extends { anchor: Anchor }>(
	list: Json | undefined,
	fields: Array<keyof T>,
): boolean =>
	Array.isArray(list) &&
	list.every((item) => {
		const value = fieldsOf<T>(item);
		return value !== undefined && hasTexts(value, fields) && checkAnchor(value.anchor).ok;
	});

type Decision = NonNullable<Notes["decision"]>;
const decisionKinds = {
	approve: true,
	comment: true,
	"request-changes": true,
} satisfies Record<Decision["kind"], true>;

function isDecision(document: Json): boolean {
	const value = fieldsOf<Decision>(document);
	return (
		value !== undefined &&
		hasTexts(value, ["kind", "body", "comparisonId", "head", "at"]) &&
		Object.hasOwn(decisionKinds, String(value.kind))
	);
}

const areResolved = (list: Json): boolean =>
	Array.isArray(list) &&
	list.every((item) => {
		const value = fieldsOf<NonNullable<Notes["resolvedFindings"]>[number]>(item);
		return value !== undefined && hasTexts(value, ["evidenceId", "at"]);
	});

function isNotes(document: Json): boolean {
	const value = fieldsOf<Notes>(document);
	return (
		value !== undefined &&
		areAnchored<Notes["comments"][number]>(value.comments, ["id", "body", "at"]) &&
		areAnchored<Notes["drafts"][number]>(value.drafts, ["body"]) &&
		(value.decision === undefined || isDecision(value.decision)) &&
		(value.resolvedFindings === undefined || areResolved(value.resolvedFindings))
	);
}

/**
 * Keeps a reviewer's marks and notes in this browser. When the browser refuses to read or write
 * them, or holds a text that isn't saved work, `saving` turns false and the scope's work stays in
 * memory until the page closes. A text it can't read is never overwritten.
 *
 * @param storage Gives the storage. It may throw, as a browser does that blocks storage.
 * @param lock Held for each change, so two tabs don't lose each other's work.
 * @param recorded The marks a scope with nothing saved starts from.
 */
export function browserStore(
	storage: () => Pick<Storage, "getItem" | "setItem">,
	lock: Lock,
	recorded: (scope: MarkScope) => Array<ReviewMark>,
): BrowserStore {
	const saving = ref(true);
	/** The text of each key this browser refused. From then on the storage isn't asked for it. */
	const refused = new Map<string, string>();
	const refuse = (key: string, text: string): void => {
		refused.set(key, text);
		saving.value = false;
	};

	const keyOf = <T>({ name }: Kind<T>, scope: MarkScope): string =>
		[
			"mergemap",
			formatVersion,
			name,
			...[scope.reviewId, scope.reviewerId, scope.comparisonId].map(encodeURIComponent),
		].join(":");

	/** The saved text of a key, or what the scope starts from when there is none to read. */
	function load<T>(kind: Kind<T>, scope: MarkScope): T {
		const key = keyOf(kind, scope);
		const start = JSON.stringify(kind.start(scope));
		let text = refused.get(key);
		if (text === undefined) {
			try {
				text = storage().getItem(key) ?? start;
				if (!kind.accepts(JSON.parse(text))) {
					throw new TypeError(`${key} isn't saved ${kind.name}.`);
				}
			} catch {
				// Not swallowed: `saving` tells the reader.
				text = start;
				refuse(key, text);
			}
		}
		return JSON.parse(text) as T;
	}

	function save<T>(kind: Kind<T>, scope: MarkScope, value: T): void {
		const key = keyOf(kind, scope);
		const text = JSON.stringify(value);
		if (refused.has(key)) {
			refused.set(key, text);
			return;
		}
		try {
			storage().setItem(key, text);
		} catch {
			refuse(key, text);
		}
	}

	const savedMarks: Kind<Array<ReviewMark>> = {
		name: "marks",
		accepts: isMarks,
		start: recorded,
	};
	const savedNotes: Kind<Notes> = {
		name: "notes",
		accepts: isNotes,
		start: () => ({ comments: [], drafts: [] }),
	};

	const marks: MarkStore = {
		transaction: (scope, work) =>
			lock(keyOf(savedMarks, scope), async () => {
				const draft = new Map(load(savedMarks, scope).map((mark) => [mark.fileId, mark]));
				let changed = false;
				const result = await work({
					list: async () => [...draft.values()],
					put: async (given) => {
						for (const mark of given) {
							draft.set(mark.fileId, mark);
							changed = true;
						}
					},
				});
				if (changed) {
					save(savedMarks, scope, [...draft.values()]);
				}
				return result;
			}),
	};
	const notes: NoteStore = {
		read: async (scope) => load(savedNotes, scope),
		update: (scope, change) =>
			lock(keyOf(savedNotes, scope), async () => {
				const next = change(load(savedNotes, scope));
				save(savedNotes, scope, next);
				return next;
			}),
	};
	return { marks, notes, saving };
}
