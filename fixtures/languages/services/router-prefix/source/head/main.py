from fastapi import FastAPI
from jobs import router

app = FastAPI()
app.include_router(router, prefix="/v1")
