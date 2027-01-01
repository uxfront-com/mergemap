export const cancel = (jobId: string) =>
	fetch(`https://example.com/jobs/${jobId}/cancel`, { method: "POST" });
