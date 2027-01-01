const path = "/jobs/7/cancel";
export const cancel = () => fetch(path, { method: "POST" });
