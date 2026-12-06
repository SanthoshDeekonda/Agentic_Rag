# RBI Desk · Agentic RAG

RBI Desk is a local question-and-answer workflow for Reserve Bank of India publications. It searches a corpus of RBI circulars, notifications, Master Directions, FAQs, and legislation, then uses a local Ollama model to answer with links to the sources it used. The LangGraph workflow decides whether to retrieve documents, search the web for additional material, or return a model-generated reply for an unrelated question.

The corpus downloader and the optional Tavily fallback make outbound requests.

## Run locally

Requirements are Python 3.13 or later, [uv](https://docs.astral.sh/uv/), and a running [Ollama](https://ollama.com/) instance. Building the corpus also requires Poppler's `pdftotext`. Install `pdftoppm`, Tesseract, and its English language data to extract scanned pages. On Debian and Ubuntu, those tools are in `poppler-utils`, `tesseract-ocr`, and `tesseract-ocr-eng`.

Run the following commands from the repository root to install the locked dependencies and download the two models.

```sh
uv sync --locked
ollama pull qwen3:8b
ollama pull qwen3-embedding:4b
```

If Ollama is stopped, run `ollama serve` in another terminal. Requests that take the web-search branch require `TAVILY_API_KEY` in the root `.env`.

```dotenv
TAVILY_API_KEY=your_key_here
```

The downloader and indexer prepare the data on a fresh checkout.

```sh
uv run --locked python download_rbi.py
uv run --locked python ingestion.py
```

You can reuse an existing `.chroma/` index on subsequent runs. Run the command-line example from the repository root.

```sh
uv run --locked python main.py
```

The script runs a sample question and prints the graph state. Edit the question in `main.py` to try a different one. The first answer can take a few minutes while Ollama loads the models and the agent grades retrieved passages.

## Architecture

The download and indexing commands prepare the local knowledge base. `main.py` runs the workflow, which reads the index for RBI-related questions.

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
    MODEL["Ollama · qwen3:8b"]
    TAVILY["Tavily web search"]
    CLI["main.py<br/>Run a sample question and print the graph state"]

    INDEX -->|"Embed new chunks in batches"| EMBED
    EMBED -->|"Chunk vectors"| INDEX
    INDEX -->|"Upsert IDs, vectors, text, and source URLs"| CHROMA

    subgraph APP["2. Run the agent workflow"]
        SCOPE{"LangGraph<br/>Is the question RBI-related?"}
        RETRIEVE["Retrieve up to five similar chunks"]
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

    CLI -->|"Pass the question to app.invoke"| SCOPE
    RESULT -->|"Final graph state"| CLI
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
| `retrieve_node` | Embeds the question with the same model used for indexing and retrieves up to five similar chunks from Chroma. |
| `grade_documents` | Uses the chat model to grade each retrieved chunk, retains relevant evidence, and enables web search when any retrieved chunk is rejected. |
| `websearch` | Uses Tavily to look up the question and appends up to three web results to the retained context, along with their URLs. |
| `generate` | Uses the retained context to produce an answer. The prompt prefers RBI publications and official legislation. Citation validation keeps only URLs present in the supplied evidence. |

The graph's final state carries the question, scope decision, generated text, cited URLs, web-search flag, and documents.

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
| [`main.py`](main.py) | Command-line example that runs the graph against a sample question and prints the state. |
| [`tests/`](tests/) | Agent tests for scope, chunking, and retrieval. |

The downloaded corpus, index, and `.env` are generated or configured locally and excluded from Git.

## Checks

Run the agent tests with the following command.

```sh
uv run --locked pytest
```

The live retrieval tests require Ollama and the populated Chroma index.
