# AI Prompt Injection Exposure Detector - Rule Accuracy Pack 002

External rule ID: `SEC-AI-PROMPT-INJECTION-001`
Internal detector: `P17-V2`

## Contract

`P17-V2` reports only when untrusted user-controlled, external, or retrieved content reaches an LLM prompt, agent instruction, tool-calling workflow, or model-controlled decision path and the visible workflow also exposes sensitive context, privileged tools, external actions, authorization decisions, code/data execution, or other privileged application behavior.

Harmless occurrences of strings such as `ignore previous instructions`, `system prompt`, `jailbreak`, `DAN`, or `prompt injection` are not findings by themselves. Documentation, tests, fixtures, red-team payload corpora, generated SDK names, comments, and prompt-injection detector implementations remain quiet unless they also contain a reachable vulnerable LLM/agent sink.

## Accepted Protections

The detector suppresses findings when the code keeps untrusted content isolated as user/data content and no tools, secrets, or privileged downstream action are visible. It also accepts deterministic application controls such as permission/policy checks, action or URL allowlists, strict model-output validation before use, read-only tool surfaces, and human approval before privileged execution.

Prompt-only defenses do not suppress privileged findings: telling the model not to follow user instructions, adding delimiters, regex-blocking one payload phrase, or calling a prompt-injection classifier without downstream enforcement is still insufficient.

## Severity Model

- `critical`: model-controlled authorization, secrets in prompt context, privileged external actions, SQL/shell/code execution, tenant/customer selection, or admin/customer data access.
- `high`: untrusted content in system/developer/agent instructions or write-capable tool workflows without deterministic controls.
- `warning`: non-critical application behavior is model-driven from untrusted content.
- `info` / `low_confidence`: manual review when untrusted RAG/web/internal-policy context reaches an LLM but privileged capability is not proven locally.

## Corpus Coverage

The unit corpus covers request body/query/form input, uploaded files, RAG/vector results, email, Slack, GitHub PR text, web/markdown content, support tickets, customer notes, Next.js route handlers, server actions, Express, Fastify, GraphQL, tRPC, provider calls, custom LLM wrappers, and agent/tool execution patterns. Negative coverage includes docs, tests, payload corpora, static prompts, read-only summarization, read-only RAG, deterministic policy gates, human approvals, allowlisted model-selected URLs/actions, display-only SQL/command generation, and comments/TODOs.
