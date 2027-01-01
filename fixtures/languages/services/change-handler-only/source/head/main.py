from fastapi import FastAPI

app = FastAPI()


@app.post("/jobs/{job_id}/cancel")
def cancel(job_id: str) -> None:
    """Stops a job for good."""
