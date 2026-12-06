import asyncio
import json
from unittest.mock import patch

import httpx
import pytest

from AgenticWorkflow.chains.question_scope_chain import QuestionScope
from backend.api import Api


@pytest.mark.parametrize("fails", [False, True])
def test_stream_reports_scope_then_answer_or_error(fails):
    async def request():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=Api), base_url="http://test"
        ) as client:
            return await client.post("/ask/stream", params={"query": "Tell me a joke"})

    with patch(
        "AgenticWorkflow.nodes.check_question_scope.question_scope_classifier"
    ) as classifier:
        if fails:
            classifier.invoke.side_effect = RuntimeError("Internal provider error")
        else:
            classifier.invoke.return_value = QuestionScope(
                is_rbi_related=False, out_of_scope_response="Ask me about RBI."
            )
        response = asyncio.run(request())

    assert response.status_code == 200
    assert response.headers["content-type"] == "application/x-ndjson"
    assert [json.loads(line) for line in response.text.splitlines()] == [
        {"type": "node", "node": "check_question_scope"},
        (
            {"type": "error"}
            if fails
            else {"type": "answer", "generation": "Ask me about RBI.", "sources": []}
        ),
    ]
