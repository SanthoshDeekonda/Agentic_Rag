# Repository Guidelines

## Project Structure

- `AgenticWorkflow/` contains the LangGraph definition and shared state. Put model prompts and structured outputs in `chains/` and graph steps in `nodes/`.
- `backend/api.py` exposes the FastAPI `POST /ask` endpoint. `main.py` loads local environment settings and starts Uvicorn on port 8000.
- `download_rbi.py` collects RBI publications into `data/`. `ingestion.py` chunks them and builds the local Chroma index in `.chroma/`.
- `tests/` covers scope classification, chunking, and retrieval. `agent_workflow.png` illustrates the graph.

## Development Commands

Run commands from the repository root with Python 3.13 or later and `uv`.

- `uv sync --locked` installs the dependencies pinned in `uv.lock`.
- `uv run --locked python download_rbi.py` downloads and extracts the corpus. PDF extraction uses Poppler, and OCR for scanned pages uses Tesseract.
- `ollama pull qwen3-embedding:4b` installs the embedding model. With Ollama running, use `uv run --locked python ingestion.py` to build or refresh the index.
- `uv run --locked python main.py` starts the API. Try `curl -X POST 'http://localhost:8000/ask?query=What+is+the+RBI'`.

## Coding Style

Use four spaces, `snake_case` for functions and new modules, `PascalCase` for classes, and `UPPER_CASE` for constants. Preserve the existing `AgenticWorkflow` package name. Use Black for formatting and isort for imports. Check edited paths with `uv run --locked black --check <paths>` and `uv run --locked isort --check-only <paths>`.

## Testing and Configuration

Use pytest and name files `test_*.py` and functions `test_*`. Run `uv run --locked pytest`, or target the mocked graph tests with `uv run --locked pytest tests/test_question_scope.py`. There is no configured coverage threshold. Load or export `GOOGLE_API_KEY` or `GEMINI_API_KEY` before running graph tests. Live retrieval tests need Ollama and a populated Chroma index. Live web fallback needs `TAVILY_API_KEY`. Keep credentials in environment variables or the ignored `.env` file.

## Commits and Pull Requests

Use short, action-oriented Git subjects, such as `Add resumable RBI vector indexing`. In pull requests, explain the change, list checks run, and link related issues when available. For API changes, include an example request and response.
