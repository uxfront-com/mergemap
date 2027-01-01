from fastapi import FastAPI

app = FastAPI()


@app.get("/jobs/{job_id}/report")
def report(job_id: str) -> None:
    """Gives its report."""
