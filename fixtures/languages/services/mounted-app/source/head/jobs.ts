export const cancel = (jobId: string) =>
	fetch(`/jobs/${jobId}/cancel`, { method: "POST" });
