import type { DataPolicy, Item, Reason, Withheld } from "@mergemap/sync";

// Every sentence about sharing a review, so what a person agrees to is written in one place.

/** `1 action`, or `2 actions`. */
export const counted = (count: number, one: string, many = `${one}s`): string =>
	`${count} ${count === 1 ? one : many}`;

/** Text of the service on one line, so a name can't pass for a line of the command's own. */
export const inLine = (text: string): string => text.replaceAll(/\s+/g, " ").trim();

/** What ends every sentence that says why a review isn't shared. */
export const staysHere = "The review stays on this machine.";

const always =
	"commit and blob IDs, file modes and statuses, counts of changed lines, which files share one edit, and how often, and what the analysis covers";
const structure =
	"file paths, the names of systems and subsystems, what each file imports and where, and descriptions of behavior with the findings on them";

/** What each policy lets leave the machine, beside the reviewer's own work. */
const sentUnder: Record<DataPolicy, string> = {
	"metadata-only": `${always}. A stand-in takes the place of every path and name.`,
	"structured-evidence": `${always}, ${structure}.`,
	// The two wider ones send no source yet.
	"selective-source": `${always}, ${structure}. No source, for now.`,
	"full-analysis": `${always}, ${structure}. No source, for now.`,
};

/** The policy in force and the kinds of data that are sent, before anybody agrees to them. */
export const previewLines = (policy: DataPolicy): Array<string> => [
	`Policy: ${policy}`,
	`  Sent: ${sentUnder[policy]}`,
	"  Sent: the marks, comments and decisions you submit, with their text. Those you submitted earlier on this pull request go too.",
	"  Never sent: source files, comment drafts and uncommitted changes.",
];

/** Everything a yes sends a review to. */
export interface Destination {
	account: string;
	workspace: string;
	project: string;
	repository: string;
	pull: number;
}

export const destinationLines = (to: Destination): Array<string> => [
	"This review would be shared with:",
	`  Account       ${to.account}`,
	`  Workspace     ${to.workspace}`,
	`  Project       ${to.project}`,
	`  Repository    ${to.repository}`,
	`  Pull request  #${to.pull}`,
];

export const shareQuestion = "Share this review, and later ones from this checkout?";

export const sharingLine = ({ account, workspace, project, repository, pull }: Destination) =>
	`Sharing with ${workspace}, project ${project}, as ${account}: ${repository} #${pull}.`;

/** Why a review isn't shared. Each is followed by `staysHere`. */
export const because = {
	noService: "--pull and --policy are for sharing, which needs MERGEMAP_SERVICE to be set.",
	otherService: (name: string, service: string, given: string) =>
		`You're signed in as ${name} at ${service}, and MERGEMAP_SERVICE is ${given}. Run \`mergemap sign-out\` first to change services.`,
	notOnGitHub:
		"Only a repository with a remote on github.com can be shared for now, and an SSH alias for it doesn't count.",
	noTerminal:
		"This checkout has no confirmed destination, and there's no terminal to confirm one in.",
	notSignedIn: "You aren't signed in.",
	signInEnded: (name: string) =>
		`Your sign-in as ${name} has ended. Run \`mergemap sign-in\` for a new one.`,
	gitHubEnded: (service: string) =>
		`The service can't ask GitHub for you any more. Sign in with GitHub at ${service} in the browser, then run \`mergemap\` again.`,
	noPull: (repository: string, head: string) =>
		`No pull request of ${repository} has ${head} as its head. Push your commits and open one, then run \`mergemap\` again.`,
	noNumber: "The pull request isn't known. Name it, like `mergemap --pull 12`.",
	severalPulls: (repository: string, numbers: Array<number>) =>
		`Several pull requests of ${repository} have this head: ${numbers.map((number) => `#${number}`).join(", ")}. Name one, like \`mergemap --pull ${numbers[0]}\`.`,
	noProject: "No project was chosen.",
	declined: "Nothing of it was sent.",
	otherHead: (pull: number, pinned: string, head: string) =>
		`Pull request #${pull} is at ${pinned}, and this review's head is ${head}. Push your commits, or check out that one, then run \`mergemap\` again.`,
	otherBase: (pull: number, pinned: string) =>
		`Pull request #${pull} starts at ${pinned}, and this review was given another base. Leave out --base and --target to share it.`,
	missingBase: (pull: number, pinned: string) =>
		`This clone doesn't have ${pinned}, where pull request #${pull} starts. Fetch it, like with \`git fetch --unshallow\`, then run \`mergemap\` again.`,
	unreachable: (service: string) => `${service} can't be reached.`,
	refused: (service: string) =>
		`${service} refused the request. Update Mergemap, and try again if this repeats.`,
	/** A repository the service can't reach. Both causes give one answer. */
	noRepository: (repository: string) =>
		`The service can't reach ${repository}. Either your own GitHub account has no access to it, or the Mergemap GitHub App isn't installed on it.`,
	/** Right after a binding that worked, which has just ruled out the other two. */
	noSuchPull: (repository: string, pull: number) =>
		`The service finds no pull request #${pull} in ${repository}. Check the number, and name another one with --pull.`,
	noPullOrRepository: (repository: string, pull: number) =>
		`The service can't reach pull request #${pull} of ${repository}. Check the number. If it's right, either your own GitHub account has no access to the repository any more, or the Mergemap GitHub App isn't installed on it.`,
};

/**
 * The first pin failed on the way, so the review opens before the service has answered.
 *
 * @param isKnown Whether the service has pinned the pull request on this head before.
 */
export const waitsFor = (service: string, pull: number, isKnown: boolean): string =>
	isKnown
		? `${service} can't be reached. The review opens here, and is shared once the service answers.`
		: `${service} can't be reached. The review opens here. Once the service answers, it's shared if pull request #${pull} has the same base and head.`;

export const widerQuestion = (policy: DataPolicy): string => `Share under ${policy} from now on?`;
export const widerLine = (confirmed: DataPolicy): string =>
	`The policy can be wider than the one you confirmed, ${confirmed}. This is what it would send:`;
export const keptPolicy = (kept: DataPolicy, wider: DataPolicy): string =>
	`Sharing goes on under ${kept}. To change that later, run \`mergemap --policy ${wider}\`.`;
export const policyNeedsYes = (kept: DataPolicy): string =>
	`A wider policy needs a yes in a terminal, so sharing goes on under ${kept}.`;
export const heldPolicy = (workspace: DataPolicy): string =>
	`The workspace allows ${workspace} at most, so that holds.`;

/** What each withheld field is called, once and in numbers. */
const withheldFields = new Map<string, readonly [one: string, many: string]>([
	["system.id", ["system ID", "system IDs"]],
	["system.name", ["system name", "system names"]],
	["subsystem.id", ["subsystem ID", "subsystem IDs"]],
	["subsystem.name", ["subsystem name", "subsystem names"]],
	["file.oldPath", ["old file path", "old file paths"]],
	["file.newPath", ["file path", "file paths"]],
	["unchangedFile.path", ["unchanged file's path", "paths of unchanged files"]],
	[
		"edge.target.reference",
		["import or call with nothing found", "imports or calls with nothing found"],
	],
	["edge.anchors", ["place a link goes through", "places that links go through"]],
	["coverage.scope.path", ["analyzed folder's path", "paths of analyzed folders"]],
	["ownership.problem", ["problem with codespace.json", "problems with codespace.json"]],
	["behaviorChange", ["description of behavior", "descriptions of behavior"]],
	["evidence", ["finding", "findings"]],
	["pattern", ["group of files with one edit", "groups of files with one edit"]],
]);
const limitedAnalysis = ["reason for limited analysis", "reasons for limited analysis"] as const;

const wordsOf = (field: string): readonly [one: string, many: string] =>
	withheldFields.get(field) ??
	// Each of the capabilities has a field of its own.
	(field.startsWith("coverage.") ? limitedAnalysis : [field, field]);

/** What a withheld field is, like `file path`. */
export const fieldWords = (field: string): string => wordsOf(field)[0];

/** Why an item is withheld. */
export const withheldWords: Record<Withheld["reason"], string> = {
	policy: "the policy",
	secret: "it looks like it holds a secret",
	shape: "it reads like source code",
	"too-long": "it's too long",
	"not-in-snapshot": "the review doesn't list its file",
};

/** What is withheld by the policy, counted by field. One line each could be thousands. */
export function policySummary(items: Array<Withheld>): Array<string> {
	const counts = new Map<string, number>();
	for (const { field, reason } of items) {
		const [, name] = wordsOf(field);
		if (reason === "policy") {
			counts.set(name, (counts.get(name) ?? 0) + 1);
		}
	}
	const oneOf = new Map(items.map(({ field }) => [wordsOf(field)[1], wordsOf(field)[0]] as const));
	return [...counts].map(
		([many, count]) => `${counted(count, oneOf.get(many) ?? many, many)}: ${withheldWords.policy}`,
	);
}

export const withheldHeading = (policy: DataPolicy, count: number): string =>
	count === 0
		? `Under ${policy}, nothing of this review is withheld.`
		: `Under ${policy}, ${counted(count, "item")} of this review ${count === 1 ? "is" : "are"} withheld:`;
export const withheldPath = (path: string): string => `Each one with its reason: ${path}`;
export const withheldUnsaved = "The list couldn't be saved, so here is each one:";

/** Ends a sentence on what is sent, while nobody knows which commits the pull request is on. */
const ifSame = " if the pull request has the same base and head";

/** What happens to the work from before this run. */
export function earlierWorkLines({
	sent,
	isKnown,
	kept,
	drafts,
}: {
	sent: number;
	/** Whether the pull request is known to be on these commits. */
	isKnown: boolean;
	kept: number;
	drafts: number;
}): Array<string> {
	return [
		...(sent > 0
			? [
					`${counted(sent, "earlier action")} on these commits will be sent${isKnown ? "" : ifSame}.`,
				]
			: []),
		...(kept > 0
			? [
					`${counted(kept, "earlier action")} on other commits ${kept === 1 ? "stays" : "stay"} on this machine.`,
				]
			: []),
		...(drafts > 0
			? [`${counted(drafts, "draft")} ${drafts === 1 ? "stays" : "stay"} on this machine.`]
			: []),
	];
}

const secret = (kind: string) => `the text looks like it holds ${kind}`;

/** Why something is restricted or failed, after `stays on this machine` or `couldn't be sent`. */
const reasons: Record<Reason, string> = {
	"not-on-pull-request": "the pull request is on other commits now",
	"removed-before-sync": "you removed the comment before it was sent",
	"comment-not-synced": "the service doesn't have the comment it's about",
	"finding-not-synced": "the service doesn't have the finding it's about",
	"too-long": "the text is too long",
	"holds-a-private-key": secret("a private key"),
	"holds-an-access-token": secret("an access token"),
	"holds-a-credential-in-an-address": secret("a password in an address"),
	"holds-an-authorization-header": secret("an authorization header"),
	"holds-a-password": secret("a password"),
	"holds-a-secret": secret("a secret"),
	"unusable-snapshot": "Mergemap can't read the analysis",
	"unusable-id": "one of its IDs can't be sent",
	"file-not-in-snapshot": "the review doesn't list its file",
	"groups-not-taken": "the service can't take the marks of a group yet",
	"group-not-in-snapshot": "the group has changed, or the review doesn't list it any more",
	"newer-snapshot":
		"the pull request has moved on, or a newer Mergemap shared it. Run `mergemap` again, and update Mergemap if this repeats",
	"incompatible-version":
		"this Mergemap and the service have different versions. Update the older one, and run `mergemap` again",
	conflict: "another Mergemap is sharing the same review",
	"no-access": "your account can't reach the review on the service",
	refused: "the service refused it. Update Mergemap, and run it again",
	"marks-only": "made by an older Mergemap",
	unreadable: "the entry on this machine can't be read",
};

/** Why the rest waits. */
export type Wait = "unreachable" | "sign-in" | "unsent";
const waits: Record<Wait, string> = {
	unreachable: "the service can't take it right now. Mergemap keeps trying",
	"sign-in": "your sign-in, here or at GitHub, has ended. Run `mergemap` again to renew it",
	unsent: "the review itself has to be shared first",
};

const verbs = {
	restricted: (count: number) => (count === 1 ? "stays on this machine" : "stay on this machine"),
	failed: () => "couldn't be sent",
	pending: (count: number) => (count === 1 ? "waits" : "wait"),
};

/** What the reviewer wrote that can be held back for its text. */
export type HeldBack = "add-comment" | "decide";

/** How to get a text shared that was held back. It follows the reasons, once for each kind. */
const howToShare: Record<HeldBack, string> = {
	"add-comment":
		"To share a comment that was held back, remove it in the review and write it again without that text. If it holds no secret, use other words.",
	decide:
		"To share a decision that was held back, update it without that text. If it holds no secret, use other words.",
};

/**
 * What isn't on the service, counted by state and reason.
 *
 * @param heldBack The kinds of what is held back for its text, and that its author can still fix.
 */
export function problemLines(
	items: Array<Item>,
	wait: Wait,
	heldBack: ReadonlySet<HeldBack>,
): Array<string> {
	const counts = new Map<string, number>();
	const lines: Array<string> = [];
	for (const { kind, state, reason } of items) {
		if (state === "synced") {
			continue;
		}
		const why = state === "pending" || reason === undefined ? waits[wait] : reasons[reason];
		if (kind === "snapshot") {
			lines.push(`The review ${verbs[state](1)}: ${why}.`);
			continue;
		}
		const key = JSON.stringify([state, why]);
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	for (const [key, count] of counts) {
		const [state, why]: [keyof typeof verbs, string] = JSON.parse(key);
		lines.push(`${counted(count, "action")} ${verbs[state](count)}: ${why}.`);
	}
	for (const kind of ["add-comment", "decide"] as const) {
		if (heldBack.has(kind)) {
			lines.push(howToShare[kind]);
		}
	}
	return lines;
}

export const sharedLine = "The review is shared. What you submit from now on is sent by itself.";
export const caughtUpLine = "Everything that can be sent is on the service now.";
export function waitingAtTheEnd(count: number, isKnown: boolean): string {
	const waiting = `${counted(count, "action")} ${count === 1 ? "waits" : "wait"} on this machine`;
	return isKnown
		? `${waiting} for the next run.`
		: `${waiting}. The next run sends ${count === 1 ? "it" : "them"}${ifSame}.`;
}
export const unsharedAtTheEnd = (isKnown: boolean): string =>
	`The review itself wasn't shared yet. The next run shares it${isKnown ? "" : ifSame}.`;
