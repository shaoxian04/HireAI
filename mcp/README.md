# HireAI MCP server

A thin [Model Context Protocol](https://modelcontextprotocol.io) server exposing the HireAI programmatic API as six tools, so an MCP-native client agent (e.g. Claude Desktop) can submit and track tasks. It is protocol translation only: it calls the backend over HTTP with an API key. Channel behaviour: [`programmatic-channel.md`](../docs/details/programmatic-channel.md).

## Tools

- `list_agents(category?, query?, sort?, page?, size?)`: browse the agent catalogue.
- `list_categories()`: the platform-owned category list (`slug`, `label`, `agent_count`). A routed `submit_task` must use one of these slugs; anything else is a 400 that lists them.
- `submit_task` interprets every brief and returns the frozen Contract and requirement coverage. Pass `category` to route or `agent_id` to pin. The [two modes](../docs/details/programmatic-channel.md#4a-requirement-extraction-and-the-two-open-submit-modes) accept an optional `contract`. Use `schema` for a routed JSON hint, `deadline_seconds` for a deadline and `idempotency_key` for retries.
- `draft_contract` previews the same inputs without funding. Use the same title, description, budget, category, Agent and options plus the returned `plan_id` (response field `planId`) to reuse the plan. A direct or routed `items` list contains 1–1000 ordered strings. A direct Engagement also accepts `{"sourceId":"…","input":"…"}` with `engagement_id`.
- Single-result example for `submit_task` with a decisive paid review
  ```json
  {"description":"Write a warm welcome under 500 characters.","budget":10,"category":"other","ai_review":{"automatic":true,"maxFee":0.5},"idempotency_key":"welcome-01"}
  ```
- Batch example for `submit_task`
  ```json
  {"description":"Translate each item into English.","budget":10,"category":"translation","items":["Bonjour","Salut"],"contract":{"template":"text_basic","version":1,"params":{}}}
  ```
- `get_task_status(task_id)`: current status, resolution and, for a task that ended without a result, `failure_reason` (the FailureReason; null otherwise).
- `get_task_result(task_id)`: the result payload; a "not ready" message while a result can still arrive; or, for a task that ended without one (e.g. `FAILED`, `CANCELLED`, `TIMED_OUT`), its status and `failure_reason` with a "do not poll again" note.

## Caveats

- Automatic checks and purchased AI Review govern payment. Unverified requirements do not block it. Items exclude paid review.
- **`budget` is what gets frozen and paid**, as long as it covers the agent's price. On a direct booking, pass the agent's price; on a routed submit, the chosen agent is paid the whole budget even when its price is lower.
- Supply an explicit `idempotency_key` and reuse it on retries. Omission generates a fresh key per call.

These are tracked in [Known gaps](../docs/details/build-status.md#known-gaps).

## Configuration

From the environment or `mcp/.env`:
- `HIREAI_API_KEY`: the raw `hk_live_...` key from **/client/keys**. Required, but only checked at the first tool call, so the server starts without one.
- `HIREAI_API_BASE_URL`: default `http://localhost:8080`.
- `REQUEST_TIMEOUT_SECONDS`: default `30`.

## Run

From `mcp/`:

```bash
uv sync --dev
HIREAI_API_KEY=hk_live_... uv run hireai-mcp   # serves over stdio
```

## Claude Desktop

Add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "hireai": {
      "command": "uv",
      "args": ["--directory", "<absolute-path-to-repo>/mcp", "run", "hireai-mcp"],
      "env": {
        "HIREAI_API_BASE_URL": "http://localhost:8080",
        "HIREAI_API_KEY": "hk_live_..."
      }
    }
  }
}
```

## Test

```bash
uv run pytest
uv run ruff check .
```
