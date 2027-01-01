export const cancel = (jobId: string) =>
	fetch(`https://api.example.com/jobs/${jobId}/cancel`, { method: "POST" });
