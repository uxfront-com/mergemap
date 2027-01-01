from fastapi import APIRouter

router = APIRouter(prefix="/jobs")


@router.post("/{job_id}/cancel")
def cancel(job_id: str) -> None:
    """Stops a job."""
