type Labels = Record<string, string>;

/** Where the numbers go. */
export interface Sink {
	send(name: string, value: number, labels: Labels): void;
}

let sink: Sink | undefined;

export const metrics = {
	/** Sends every later number to a sink. Until then they are dropped. */
	sendTo(to: Sink): void {
		sink = to;
	},
	/** Counts one event. */
	count(name: string, labels: Labels): void {
		sink?.send(name, 1, labels);
	},
	/** Records a time in milliseconds. */
	record(name: string, value: number, labels: Labels): void {
		sink?.send(name, value, labels);
	},
};
