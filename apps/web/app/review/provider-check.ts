import type { ProviderCheck } from "@mergemap/api";

/** What the page says of a check, and how: as an alert, as a plain note or among the counts. */
interface CheckWords {
	as: "alert" | "note" | "count";
	text: string;
}

const format = new Intl.NumberFormat("en");
/** A count with its thousands apart, like `2,999 files`. */
const grouped = (count: number, one: string): string =>
	`${format.format(count)} ${count === 1 ? one : `${one}s`}`;

const reasons: Record<Extract<ProviderCheck, { kind: "unchecked" }>["reason"], string> = {
	"other-commits": "GitHub's list is for other commits than this review.",
	"too-large": "GitHub lists only 3,000 files.",
	unavailable: "GitHub didn't give one that could be used. Reload the page to try again.",
};

/** What to say of how a review's files compare with GitHub's list. */
export function checkWords(check: ProviderCheck): CheckWords {
	switch (check.kind) {
		case "incomplete": {
			const missing = grouped(check.missing, "changed path");
			return {
				as: "alert",
				text: `This review isn't complete. GitHub lists ${missing} that it lacks, so check the pull request on GitHub before you decide.`,
			};
		}
		case "unchecked":
			return {
				as: "note",
				text: `This review's files weren't compared with GitHub's list, because ${reasons[check.reason]}`,
			};
		case "complete": {
			const files = grouped(check.files, "file");
			const lines = `+${format.format(check.added)} −${format.format(check.removed)}`;
			return { as: "count", text: `The same files as GitHub: ${files}, ${lines}` };
		}
	}
}
