export const cancel = (jobId: string) =>
	fetch(`/v1/jobs/${jobId}/cancel`, { method: "POST" });
