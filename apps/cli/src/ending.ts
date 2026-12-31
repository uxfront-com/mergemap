/** The exit code of a command that Ctrl+C ended: 128, and SIGINT's number. */
export const INTERRUPTED = 130;

/**
 * Takes over Ctrl+C and `SIGTERM`: the first aborts the signal, for the command to end well, and a
 * second one ends it at once.
 */
export function takeSignals(): AbortSignal {
	const controller = new AbortController();
	const end = () => {
		if (controller.signal.aborted) {
			process.exit(INTERRUPTED);
		}
		controller.abort();
	};
	process.on("SIGINT", end);
	process.on("SIGTERM", end);
	return controller.signal;
}

/** Waits until a signal is aborted. */
export const aborted = (signal: AbortSignal): Promise<"ended"> =>
	new Promise((resolve) => {
		if (signal.aborted) {
			resolve("ended");
		}
		signal.addEventListener("abort", () => resolve("ended"), { once: true });
	});
