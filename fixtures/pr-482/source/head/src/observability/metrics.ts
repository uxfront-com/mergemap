/** The numbers the engine sends. A name that isn't here is a mistake in the caller. */
export type MetricName =
	| `step.${"succeeded" | "failed" | "retrying" | "cancelled"}`
	| "step.duration"
	| "step.backoff"
	| "span.duration";

type Labels = Record<string, string>;

/** Where the numbers go. */
export interface Sink {
	send(name: MetricName, value: number, labels: Labels): void;
}

let sink: Sink | undefined;

export const metrics = {
	/** Sends every later number to a sink. Until then they are dropped. */
	sendTo(to: Sink): void {
		sink = to;
	},
	/** Counts one event. */
	count(name: MetricName, labels: Labels): void {
		sink?.send(name, 1, labels);
	},
	/** Records a time in milliseconds. */
	record(name: MetricName, value: number, labels: Labels): void {
		sink?.send(name, value, labels);
	},
};
