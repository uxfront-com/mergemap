from fastapi import FastAPI

app = FastAPI()
CANCEL = "/jobs/{job_id}/cancel"


@app.post(CANCEL)
def cancel(job_id: str) -> None:
    """Stops a job."""
