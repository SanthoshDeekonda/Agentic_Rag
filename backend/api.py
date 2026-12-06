from fastapi import FastAPI

from AgenticWorkflow.graph import app

Api = FastAPI()


@Api.post("/ask")
async def invoke_agent(query: str):
    workflow_result = await app.ainvoke(input={"question": query})

    return {
        "sources": workflow_result["sources"],
        "generation": workflow_result["generation"],
    }
