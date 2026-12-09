# RBI Desk · Agentic RAG

RBI Desk is a question-and-answer app for Reserve Bank of India publications. Ask a question in the browser or choose an example to get started. The LangGraph workflow searches a corpus of RBI circulars, notifications, Master Directions, FAQs, and legislation and uses Gemini to answer with links to the sources it used. It can also search the web for additional evidence or redirect an unrelated question.

The corpus downloader and the optional Tavily fallback make outbound requests.

## Run locally

Requirements are Python 3.13 or later, [uv](https://docs.astral.sh/uv/), Node.js 20.19+ or 22.12+ with npm, and a running [Ollama](https://ollama.com/) instance for embeddings. Building the corpus also requires Poppler's `pdftotext`. Install `pdftoppm`, Tesseract, and its English language data to extract scanned pages. On Debian and Ubuntu, those tools are in `poppler-utils`, `tesseract-ocr`, and `tesseract-ocr-eng`.

Run the following commands from the repository root to install the locked dependencies and download the embedding model.

```sh
uv sync --locked
ollama pull qwen3-embedding:4b
npm --prefix frontend ci
```

If Ollama is stopped, run `ollama serve` in another terminal. Set `GOOGLE_API_KEY` or `GEMINI_API_KEY` for Gemini. Requests that take the web-search branch also require `TAVILY_API_KEY`. Put keys in the repository-root `.env` file or export them in the backend environment.

```dotenv
GOOGLE_API_KEY=your_key_here
TAVILY_API_KEY=your_key_here
```

The downloader and indexer prepare the data on a fresh checkout.

```sh
uv run --locked python download_rbi.py
uv run --locked python ingestion.py
```

You can reuse an existing `.chroma/` index. For frontend development, start FastAPI and Vite from the repository root in separate terminals.

```sh
uv run --locked python main.py
```

```sh
npm --prefix frontend run dev
```

Open [RBI Desk](http://localhost:5173). Vite forwards question requests to FastAPI on port 8000. Submitting clears the question field and shows the current agent step until the answer is ready. If a request fails and the field is empty, RBI Desk restores the question so you can retry.

### Serve a production build

Build the frontend before starting FastAPI. With the server credentials exported, run these commands from the repository root.

```sh
npm --prefix frontend ci
npm --prefix frontend run build
uv run --locked uvicorn backend.api:Api --host 127.0.0.1 --port 8000
```

Open [RBI Desk](http://127.0.0.1:8000). If you keep credentials in a root `.env` file, add `--env-file .env` to the Uvicorn command. Deploy the Python app and the generated `frontend/dist/` directory together, along with access to the Chroma index and Ollama. FastAPI serves both the browser app and the API on the same origin.

## Run the backend with Docker

Build from the repository root. The image includes the existing `.chroma/` index and `data/` corpus when present. Prepare them before building if you want the image to start with a populated index.

```sh
docker build -t rbi-desk-backend .
```

Start Ollama on the host and install `qwen3-embedding:4b` with `ollama pull qwen3-embedding:4b`. On Linux, use host networking to reach Ollama at its default loopback address. Docker reads `.env` at runtime to supply API credentials.

```sh
docker run --rm --network host --env-file .env rbi-desk-backend
```

On Docker Desktop, publish port 8000 and point the embedding client at the host.

```sh
docker run --rm -p 8000:8000 --env-file .env \
  -e OLLAMA_HOST=http://host.docker.internal:11434 rbi-desk-backend
```

Open the [API docs](http://localhost:8000/docs) or call the backend directly.

```sh
curl -X POST 'http://localhost:8000/ask?query=What+is+the+RBI'
```

The image also supports `python download_rbi.py` and `python ingestion.py` as container commands. For runs that update the corpus or index, mount persistent storage at `/app/data` and `/app/.chroma` and use the same mounts when starting the API. Docker seeds new named volumes from the image contents at those paths.

## Architecture

The download and indexing commands prepare the local knowledge base. The React page sends each question to FastAPI, which runs the workflow and reads the index for RBI-related questions.

```mermaid
flowchart TB
    subgraph PREP["1. Prepare and refresh the knowledge base"]
        RBI["RBI archives, standing publications, and RSS"]
        LAW["India Code and Ministry of Finance<br/>official copies for selected legislation"]
        DOWNLOAD["download_rbi.py<br/>Discover, deduplicate, fetch, and extract HTML/PDF/OCR"]
        TXT["data/*.txt<br/>UTF-8 text with publication dates and source URLs"]
        REPORT["manifest.jsonl and download_report.json<br/>Checksums, extraction status, and coverage"]
        INDEX["ingestion.py<br/>Load LangChain documents, split text, and skip known chunk IDs"]
        RBI --> DOWNLOAD
        LAW --> DOWNLOAD
        DOWNLOAD --> TXT --> INDEX
        DOWNLOAD --> REPORT
    end

    EMBED["Ollama · qwen3-embedding:4b"]
    CHROMA[("Local Chroma<br/>.chroma/ · RBI_VECTOR_STORE")]
    MODEL["Gemini · gemini-3.5-flash-lite"]
    TAVILY["Tavily web search"]
    UI["RBI Desk · React"]
    API["FastAPI · POST /ask/stream"]

    INDEX -->|"Embed new chunks in batches"| EMBED
    EMBED -->|"Chunk vectors"| INDEX
    INDEX -->|"Upsert IDs, vectors, text, and source URLs"| CHROMA

    subgraph APP["2. Run the agent workflow"]
        SCOPE{"LangGraph<br/>Is the question RBI-related?"}
        RETRIEVE["Retrieve up to four similar chunks"]
        GRADE{"Grade each retrieved chunk for relevance"}
        SEARCH["Add web results to the retained evidence"]
        GENERATE["Generate a grounded answer and validate citations"]
        RESULT["Return answer and source URLs"]

        SCOPE -->|"Unrelated · model-written reply"| RESULT
        SCOPE -->|"RBI-related"| RETRIEVE --> GRADE
        GRADE -->|"Any chunk rejected"| SEARCH --> GENERATE
        GRADE -->|"No chunk rejected"| GENERATE
        GENERATE --> RESULT
    end

    UI -->|"Submit a question"| API
    API -->|"Start the LangGraph run"| SCOPE
    RESULT -->|"Answer and sources"| API
    API -->|"Stream node progress and the final answer"| UI
    RETRIEVE <-->|"Embed the question"| EMBED
    RETRIEVE <-->|"Similarity query and matching chunks"| CHROMA
    SCOPE -.-> MODEL
    GRADE -.-> MODEL
    GENERATE -.-> MODEL
    SEARCH <-->|"Search query and snippets"| TAVILY
```

### Agent workflow

![LangGraph execution diagram showing scope check, retrieval, document grading, optional web search, and generation](agent_workflow.png)

| Node | What it does |
| --- | --- |
| `check_question_scope` | Classifies the question. For unrelated requests, the same model call writes a user-facing reply and the graph exits. |
| `retrieve_node` | Embeds the question with the same model used for indexing and retrieves up to four similar chunks from Chroma. |
| `grade_documents` | Uses the chat model to grade each retrieved chunk, retains relevant evidence, and enables web search when any retrieved chunk is rejected. |
| `websearch` | Uses Tavily to look up the question and appends up to three web results to the retained context, along with their URLs. |
| `generate` | Uses the retained context to produce an answer. The prompt prefers RBI publications and official legislation. Citation validation keeps only URLs present in the supplied evidence. |

The graph's final state carries the question, scope decision, generated text, cited URLs, web-search flag, and documents.

The browser uses `POST /ask/stream?query=...`. The response is newline-delimited JSON with `node` events as steps start and a final `answer` or `error` event. API clients that only need the completed answer can use `POST /ask?query=...`.

## Corpus and index

### Download and extract publications

[`download_rbi.py`](download_rbi.py) discovers English-language notifications, circulars, Master Circulars, and selected regulatory or consumer-facing press releases from RBI archives and feeds. Standing collections include Master Directions, FAQs, guidance, and the Legal Framework's Acts, rules, regulations, and schemes. Selected legislation uses official copies from India Code or the Ministry of Finance when needed.

The downloader extracts HTML or PDF text, uses OCR for scanned pages when available, and records extraction warnings. The default archive window covers the preceding three years in India time. Use explicit dates to reproduce the original backfill or to refresh a specific period.

```sh
uv run --locked python download_rbi.py --since 2023-11-25 --until 2026-11-25
uv run --locked python download_rbi.py --since 2023-11-25 --until 2026-11-25 --retry-incomplete
```

Use `--retry-incomplete` to reuse previously completed files and retry failed or partial extractions. `--workers` controls the concurrent requests and defaults to 10. The downloader can return a nonzero status when some sources are incomplete, even when it successfully writes other files and the coverage report.

| Output | Contents |
| --- | --- |
| `data/*.txt` | Extracted UTF-8 text and a metadata header containing the title, exact text source URL, and any available dates, status, and extraction notes. |
| `data/manifest.jsonl` | Per-document identifiers, source links, checksums, and extraction results. |
| `data/download_report.json` | Archive coverage, files by category, excluded press releases, and incomplete listings or downloads. |

A usable text file can still have a missing annexure. Check the report and manifest when auditing coverage. The downloader can preserve previously usable text when a source is temporarily unavailable.

### Convert text to a searchable index

[`ingestion.py`](ingestion.py) converts each text file into a LangChain `Document`. The whole file becomes `page_content`, and the header's `Text source URL` becomes `metadata["source"]`. The following steps build the index.

1. Splits the documents into chunks of up to 2,500 characters with a configured 400-character overlap.
2. Computes stable chunk IDs from the source URL and chunk text, then skips IDs already present in Chroma.
3. Embeds new text in batches of 32 using `qwen3-embedding:4b`.
4. Upserts the embeddings, chunk text, IDs, and source metadata into `RBI_VECTOR_STORE` under `.chroma/`.

For routine updates, rerun the downloader and then the indexer against the existing index. This adds new and changed chunks and retains earlier versions. Rebuild into a fresh index when you need it to mirror the current text files exactly. Corpus freshness depends on when you last ran both steps. Check cited dates and the official source for rules currently in force.

## Project layout

| Path | Purpose |
| --- | --- |
| [`download_rbi.py`](download_rbi.py) | Publication discovery, downloads, text extraction, and reports. |
| [`ingestion.py`](ingestion.py) | LangChain document loading, chunking, embedding, and Chroma access. |
| [`AgenticWorkflow/`](AgenticWorkflow/) | Graph, shared state, prompts, and agent nodes. |
| [`frontend/`](frontend/) | React question-and-answer interface and Vite configuration. |
| [`backend/api.py`](backend/api.py) | FastAPI question endpoint and production frontend serving. |
| [`main.py`](main.py) | Starts the local FastAPI server. |
| [`tests/`](tests/) | Agent tests for scope, chunking, and retrieval. |

The downloaded corpus, index, and `.env` are generated or configured locally and excluded from Git.

## Checks

Run the agent tests with the following command.

```sh
uv run --locked pytest
```

The live retrieval tests require Ollama and the populated Chroma index. Export a Gemini API key in the shell before running the Python suite. To check that the frontend builds, run `npm --prefix frontend run build`.
