import type { Anchor } from "@mergemap/contracts";

import { lineText } from "./places";
import type { Spot, SyncItem, SyncState } from "./provider";
import { decisionWords } from "./words";

export const stateWords: Record<SyncState, string> = {
	pending: "Pending",
	synced: "Synced",
	restricted: "Restricted",
	failed: "Failed",
};

/** What an unsent item is, and the text the reviewer wrote in it. */
export interface ItemText {
	title: string;
	body?: string;
}

const nameIn = (names: Map<string, string>, fileId: string): string => names.get(fileId) ?? fileId;

const placeText = (names: Map<string, string>, anchor: Anchor): string =>
	[nameIn(names, anchor.fileId), lineText(anchor)].filter(Boolean).join(", ");

/** What an item goes by in the list of unsent work. */
export function itemText({ about }: SyncItem, names: Map<string, string>): ItemText {
	if (about.kind === "report") {
		return { title: "The report" };
	}
	if (about.kind === "unknown") {
		return { title: "An earlier action" };
	}
	const { action } = about;
	switch (action.kind) {
		case "mark-file":
			return { title: `Mark on ${nameIn(names, action.fileId)}` };
		case "unmark-file":
			return { title: `Mark taken off ${nameIn(names, action.fileId)}` };
		case "mark-group":
			return { title: "Marks on a group" };
		case "undo-group":
			return { title: "Marks taken off a group" };
		case "add-comment":
			return { title: `Comment on ${placeText(names, action.anchor)}`, body: action.body };
		case "remove-comment":
			return { title: "A comment removed" };
		case "restore-comment":
			return { title: "A comment put back" };
		case "resolve-finding":
			return { title: "A finding resolved" };
		case "reopen-finding":
			return { title: "A finding opened again" };
		case "decide":
			return { title: `Decision: ${decisionWords[action.decision]}`, body: action.body };
	}
}

/** Where an old draft was, on the revision it was written on. */
export function draftTitle({ fileId, line }: Spot, names: Map<string, string>): string {
	const where = line === undefined ? "" : `, ${line.side === "old" ? "removed line" : "line"} `;
	return `Draft on ${nameIn(names, fileId)}${where}${line?.number ?? ""}, on an earlier revision`;
}
