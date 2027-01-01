export const ping = () => fetch("https://example.com/ping");
export const cancel = (jobId: string) =>
	fetch(`/jobs/${jobId}/cancel`, { method: "POST" });
