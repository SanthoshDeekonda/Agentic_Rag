import { useRef, useState } from "react";

const API_ORIGIN = import.meta.env.VITE_API_ORIGIN ??
    (import.meta.env.DEV ? "" : `${window.location.protocol}//13.206.101.65`);

const EXAMPLE_QUESTIONS = [
    "What is the RBI’s role?",
    "How do I file a complaint under the RBI Integrated Ombudsman Scheme?",
    "What does remittance of assets mean under RBI rules?",
    "A customer loses ₹50,000 through an unauthorized online transaction and reports it within two working days. Who bears the liability under RBI guidelines?",
    "How do RBI's KYC guidelines relate to Anti-Money Laundering (AML) regulations?",
];

const NODE_LABELS = {
    check_question_scope: "Checking whether your question is about RBI…",
    retrieve_node: "Searching RBI publications…",
    grade_documents: "Checking which sources are relevant…",
    websearch: "Searching the web for more evidence…",
    generate: "Writing your answer…",
};

function getSourceLinks(sources) {
    if (!Array.isArray(sources)) return [];

    const links = new Map();
    for (const source of sources) {
        if (typeof source !== "string") continue;

        try {
            const url = new URL(source);
            if (url.protocol === "https:" || url.protocol === "http:") {
                links.set(url.href, { href: url.href, label: source });
            }
        } catch {
            // Skip source strings that are not absolute URLs.
        }
    }
    return [...links.values()];
}

async function askAgent(question, onNode) {
    const params = new URLSearchParams({ query: question });
    const response = await fetch(`${API_ORIGIN}/ask/stream?${params}`, {
        method: "POST",
        headers: { Accept: "application/x-ndjson" },
    });
    if (!response.ok || !response.body) throw new Error("Question request failed");

    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let partial = "";
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) throw new Error("The stream ended before the agent answered");

            const lines = (partial + value).split("\n");
            partial = lines.pop();
            for (const line of lines) {
                const event = JSON.parse(line);
                if (event.type === "node") {
                    onNode(event.node);
                } else if (event.type === "answer") {
                    return readAnswer(event);
                } else if (event.type === "error") {
                    throw new Error("The agent could not answer");
                }
            }
        }
    } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
    }
}

function readAnswer({ generation, sources }) {
    if (typeof generation !== "string" || !generation.trim()) {
        throw new Error("The agent returned an empty answer");
    }
    return { text: generation.trim(), sources: getSourceLinks(sources) };
}

export default function App() {
    const [question, setQuestion] = useState("");
    const [exchange, setExchange] = useState(null);
    const questionField = useRef(null);
    const pending = exchange?.status === "pending";
    const answerReady = exchange?.status === "answered";

    function selectExample(example) {
        setQuestion(example);
        questionField.current.focus();
    }

    async function submitQuestion(event) {
        event.preventDefault();
        const submitted = question.trim();
        if (!submitted || pending) return;

        setQuestion("");
        setExchange({ status: "pending", question: submitted });
        try {
            const answer = await askAgent(submitted, (node) => {
                setExchange({ status: "pending", question: submitted, node });
            });
            setExchange({ status: "answered", question: submitted, answer });
        } catch {
            setQuestion((draft) => draft || submitted);
            setExchange({ status: "failed", question: submitted });
        }
    }

    return (
        <>
            <header className="site-header">
                <div className="site-header-inner">
                    <span className="brand-mark" aria-hidden="true">
                        <span />
                    </span>
                    <span>RBI Desk</span>
                </div>
            </header>

            <main>
                <div className="intro">
                    <h1>Ask about RBI</h1>
                    <p>Ask a question about Reserve Bank of India rules, guidance, or publications.</p>
                </div>

                <form onSubmit={submitQuestion}>
                    <label htmlFor="question">Your question</label>
                    <div className="composer">
                        <textarea
                            id="question"
                            ref={questionField}
                            value={question}
                            onChange={(event) => setQuestion(event.target.value)}
                            placeholder="What would you like to know?"
                            rows={2}
                        />
                        <button
                            className="submit-button"
                            type="submit"
                            disabled={!question.trim() || pending}
                        >
                            Ask <span aria-hidden="true">→</span>
                        </button>
                    </div>
                </form>

                {pending && <p className="pending-question">{exchange.question}</p>}
                <div role="status" className={pending ? "pending-status" : "visually-hidden"}>
                    {pending && (
                        <>
                            <span className="spinner" aria-hidden="true" />
                            {NODE_LABELS[exchange.node] ?? "Starting the agent…"}
                        </>
                    )}
                    {answerReady && "Answer ready."}
                </div>

                {exchange?.status === "failed" && (
                    <p className="error-message" role="alert">
                        RBI Desk couldn’t get an answer. Try submitting your question again.
                    </p>
                )}

                {answerReady && (
                    <section className="answer-card" aria-labelledby="answer-heading">
                        <h2 id="answer-heading">Answer</h2>
                        <p className="submitted-question">{exchange.question}</p>
                        <p className="answer-text">{exchange.answer.text}</p>
                        {exchange.answer.sources.length > 0 && (
                            <div className="sources">
                                <h3>Sources</h3>
                                <ul>
                                    {exchange.answer.sources.map(({ href, label }) => (
                                        <li key={href}>
                                            <a href={href}>{label}</a>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}
                    </section>
                )}

                <section className="examples" aria-labelledby="examples-heading">
                    <h2 id="examples-heading">Example questions</h2>
                    <ul>
                        {EXAMPLE_QUESTIONS.map((example) => (
                            <li key={example}>
                                <button type="button" onClick={() => selectExample(example)}>
                                    <span>{example}</span>
                                    <span className="example-arrow" aria-hidden="true">+</span>
                                </button>
                            </li>
                        ))}
                    </ul>
                </section>
            </main>
        </>
    );
}
