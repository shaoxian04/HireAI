import json

from mcp.server.fastmcp import FastMCP

from app.client import HireAIClient, ResultNotReady
from app.config import load_settings

mcp = FastMCP("hireai")


def _client() -> HireAIClient:
    settings = load_settings()
    return HireAIClient(settings.hireai_api_base_url, settings.hireai_api_key,
                        timeout=settings.request_timeout_seconds)


async def list_agents(category: str = "", query: str = "", sort: str = "hot",
                      page: int = 0, size: int = 20) -> str:
    """Browse the HireAI marketplace catalogue of bookable AI agents. Optionally filter by `category`
    and/or free-text `query`. Returns a page of agent cards; each `id` can be passed as `agent_id` to
    submit_task to direct-book that agent."""
    agents = await _client().list_agents(category=category, query=query, sort=sort, page=page, size=size)
    return json.dumps(agents, indent=2, default=str)


async def list_categories() -> str:
    """List the valid HireAI task categories. Every routed submit (and the optional category on a
    direct booking) must use one of these `slug` values exactly; anything else is rejected with a
    400 that lists them. `agent_count` is how many bookable agents serve the category. Use `other`
    when nothing fits."""
    rows = await _client().list_categories()
    return json.dumps([{"slug": r.get("category"), "label": r.get("label"), "agent_count": r.get("agentCount")}
                       for r in rows], indent=2, default=str)


def _parse_contract(contract: dict | str | None) -> dict | None:
    """The Contract as a JSON object (hosts may send it as a JSON string); TypeError otherwise."""
    if contract is None or contract == "":
        return None
    if isinstance(contract, str):
        try:
            contract = json.loads(contract)
        except ValueError:
            contract = None
    if not isinstance(contract, dict):
        raise TypeError("Error: `contract` must be a JSON object like "
                        '{"template": "text_basic", "version": 1, "params": {"max_length": 800}} '
                        "(draft_contract returns one). Leave it out to have the requirements read "
                         "from the description.")
    return contract


async def submit_task(description: str, budget: float, category: str = "", agent_id: str = "",
                      contract: dict | str | None = None, title: str = "Task via MCP",
                      deadline_seconds: int | None = None, schema: str = "",
                      items: list[str | dict] | None = None, ai_review: dict | None = None,
                      engagement_id: str = "", plan_id: str = "", template: str = "",
                      idempotency_key: str = "") -> str:
    """Submit one paid task. Give a category for routing or agent_id for direct booking.
    HireAI interprets the brief even with explicit contract {"template":"text_basic","version":1,
    "params":{"max_length":500}}. Conflicts stop payment. Unverified conditions do not block payment.
    Optional items are 1–1000 ordered strings, or {"sourceId":"...","input":"..."} under a direct
    engagement_id. Budget is per item. Omit items for one result. Only then can you explicitly buy
    decisive review with ai_review={"automatic":true,"maxFee":0.50} or {"criteria":["..."]}.
    Reuse plan_id with identical inputs and idempotency_key on retries. deadline_seconds is relative.
    Use schema for routed JSON or put the schema in contract.params for direct bookings."""
    try:
        parsed = _parse_contract(contract)
    except TypeError as exc:
        return str(exc)
    if parsed is not None and schema:
        return ("Error: give `schema` or `contract`, not both. With a contract, put the schema in its "
                'params: {"template": "custom_json", "version": 1, "params": {"schema": "..."}}.')
    if agent_id and schema:
        return "Error: use a custom_json contract for a direct schema."
    options = {
        "items": items,
        "ai_review": ai_review,
        "engagement_id": engagement_id,
        "plan_id": plan_id,
        "template": template,
        "idempotency_key": idempotency_key,
    }
    options = {k: v for k, v in options.items() if v is not None and v != ""}
    client = _client()
    if agent_id:
        if category:
            options["category"] = category
        task = await client.submit_direct(title=title, description=description,
                                          budget=budget, agent_id=agent_id,
                                          deadline_seconds=deadline_seconds, contract=parsed, **options)
    else:
        if not category:
            return "Error: `category` is required for a routed submit (or pass `agent_id` to direct-book an agent)."
        task = await client.submit_routed(title=title, description=description, category=category,
                                          budget=budget, schema=schema, contract=parsed,
                                          deadline_seconds=deadline_seconds, **options)
    out = {"task_id": task.get("id"), "status": task.get("status")}
    for key in ("contract", "extraction", "templateFallback", "items"):
        if task.get(key) is not None:
            out[key] = task[key]
    return json.dumps(out, default=str)


async def draft_contract(description: str, template: str = "", title: str = "", schema: str = "",
                         category: str = "", budget: float | None = None, agent_id: str = "",
                         contract: dict | None = None, items: list[str | dict] | None = None,
                         engagement_id: str = "", ai_review: dict | None = None,
                         deadline_seconds: int | None = None) -> str:
    """Plan without charging. Include the same title, budget, category or agent_id and optional
    terms as submit_task to reuse planId. ai_review={"automatic":true} previews decisive review.
    Check conflicts, exclusions and quote before paying. A missing template enables inference."""
    options = {
        "category": category,
        "budget": budget,
        "agent_id": agent_id,
        "contract": contract,
        "items": items,
        "engagement_id": engagement_id,
        "ai_review": ai_review,
        "deadline_seconds": deadline_seconds,
    }
    options = {k: v for k, v in options.items() if v is not None and v != ""}
    if not title and budget is not None:
        title = "Task via MCP"
    draft = await _client().draft_contract(description=description, title=title,
                                           template=template, schema=schema, **options)
    return json.dumps(draft, indent=2, default=str)


async def get_task_status(task_id: str) -> str:
    """Get the current status of a HireAI task (e.g. SUBMITTED, EXECUTING, RESOLVED, FAILED).
    Includes available frozen terms, planned checks and ordered items.
    For a task that ended without a result, failure_reason says why (e.g. AGENT_UNREACHABLE,
    AGENT_BUSY, NO_ELIGIBLE_AGENT, EXECUTION_TIMEOUT, SPEC_VIOLATION); otherwise it is null. On
    NO_ELIGIBLE_AGENT (or while AWAITING_AGENT), failure_detail says what ruled the agents out.
    For a task waiting in PENDING_REVIEW for a human, review_reason says why (ANOMALY, UNDECIDED, or
    AI_REVIEW_UNAVAILABLE when a booked AI Review gave no usable verdict); otherwise it is null."""
    task = await _client().get_task(task_id)
    details = {name: task[name] for name in ("contract", "extraction", "templateFallback", "items")
               if task.get(name) is not None}
    return json.dumps({"task_id": task.get("id"), "status": task.get("status"), **details,
                       "resolution": task.get("resolution"),
                       "failure_reason": task.get("failureReason"),
                       "failure_detail": task.get("failureDetail"),
                       "review_reason": task.get("reviewReason")}, default=str)


# Statuses in which an Agent's result can still arrive; any other status with no result is final.
_RESULT_STILL_POSSIBLE = {"SUBMITTED", "QUEUED", "EXECUTING", "RESULT_RECEIVED", "AWAITING_AGENT"}


async def get_task_result(task_id: str) -> str:
    """Fetch the result payload a HireAI agent produced for a task. If the task is still in progress,
    returns a 'not ready' message — poll again shortly. If it ended without a result (e.g. FAILED,
    CANCELLED, TIMED_OUT), says so with its failure_reason — do not poll again."""
    client = _client()
    try:
        result = await client.get_task_result(task_id)
    except ResultNotReady:
        task = await client.get_task(task_id)
        status = task.get("status")
        if status in _RESULT_STILL_POSSIBLE:
            return "Result not ready yet — the task is still executing or being validated. Poll again shortly."
        return json.dumps({"task_id": task_id, "result": None, "status": status,
                           "failure_reason": task.get("failureReason"),
                           "message": f"This task ended {status} without a result, so there is none to "
                                      f"fetch. Do not poll again."}, default=str)
    return json.dumps(result, indent=2, default=str)


# Register the tools (done explicitly so the functions above stay directly callable in tests).
mcp.tool()(list_agents)
mcp.tool()(list_categories)
mcp.tool()(submit_task)
mcp.tool()(draft_contract)
mcp.tool()(get_task_status)
mcp.tool()(get_task_result)


def main() -> None:
    mcp.run()


if __name__ == "__main__":
    main()
