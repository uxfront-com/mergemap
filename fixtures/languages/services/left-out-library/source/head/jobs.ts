import axios from "axios";

export const cancel = (jobId: string) => axios.post(`/jobs/${jobId}/cancel`);
