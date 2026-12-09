import json
import logging
from collections.abc import AsyncIterator
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from fastapi.middleware.cors import CORSMiddleware

from AgenticWorkflow.graph import app

Api = FastAPI(
    title="RBI Backend",
    docs_url=None,
    redoc_url=None,
    openapi_url=None
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "https://agentic-rag9865.web.app"
    ],
    allow_credentials=True,
    allow_methods=["GET", "POST"],
    allow_headers=["Authorization", "Content-Type"],
)

FRONTEND_DIST = Path(__file__).resolve().parents[1] / "frontend" / "dist"
logger = logging.getLogger(__name__)


@Api.post("/ask")
async def invoke_agent(query: str):
    workflow_result = await app.ainvoke(input={"question": query})

    return {
        "sources": workflow_result["sources"],
        "generation": workflow_result["generation"],
    }


async def stream_agent_events(query: str) -> AsyncIterator[str]:
    try:
        result = {}
        async for event in app.astream(
            {"question": query},
            stream_mode=["tasks", "values"],
            output_keys=["generation", "sources"],
            version="v2",
        ):
            data = event["data"]
            if event["type"] == "tasks" and "input" in data:
                yield json.dumps({"type": "node", "node": data["name"]}) + "\n"
            elif event["type"] == "values":
                result = data

        yield (
            json.dumps(
                {
                    "type": "answer",
                    "generation": result["generation"],
                    "sources": result["sources"],
                }
            )
            + "\n"
        )
    except Exception:
        logger.exception("Agent progress stream failed")
        yield '{"type":"error"}\n'


@Api.post("/ask/stream")
async def stream_agent(query: str):
    return StreamingResponse(
        stream_agent_events(query),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


if (FRONTEND_DIST / "index.html").is_file() and (FRONTEND_DIST / "assets").is_dir():
    Api.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")

    @Api.get("/", include_in_schema=False)
    def frontend():
        return FileResponse(
            FRONTEND_DIST / "index.html", headers={"Cache-Control": "no-cache"}
        )
