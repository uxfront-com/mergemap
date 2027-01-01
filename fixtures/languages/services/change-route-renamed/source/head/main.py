from fastapi import FastAPI

app = FastAPI()


@app.post("/jobs/{job_id}/stop")
def cancel(job_id: str) -> None:
    """Stops a job."""
