import uuid
from typing import Any

import httpx


class HireAIError(Exception):
    """A structured error from the HireAI backend (a non-success WebResult or a transport failure)."""

    def __init__(self, message: str, *, code: str | None = None, status: int | None = None):
        super().__init__(message)
        self.code = code
        self.status = status


class ResultNotReady(Exception):
    """The task has no result yet (backend returned NOT_FOUND) — the caller should keep polling."""


class HireAIClient:
    """Thin async REST client for the HireAI programmatic API. Protocol translation only: sends the
    ApiKey credential, unwraps the WebResult envelope, maps errors. No business logic."""

    def __init__(self, base_url: str, api_key: str, *, timeout: float = 30.0):
        self._base_url = base_url.rstrip("/")
        self._api_key = api_key
        self._timeout = timeout

    def _auth_headers(self) -> dict[str, str]:
        return {"Authorization": f"ApiKey {self._api_key}"}

    async def _request(self, method: str, path: str, *, params: dict | None = None,
                       json: dict | None = None, extra_headers: dict | None = None) -> Any:
        headers = self._auth_headers()
        if extra_headers:
            headers.update(extra_headers)
        url = f"{self._base_url}{path}"
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            try:
                resp = await client.request(method, url, params=params, json=json, headers=headers)
            except httpx.HTTPError as exc:
                raise HireAIError(f"Could not reach HireAI backend: {exc}") from exc
        return self._unwrap(resp)

    @staticmethod
    def _unwrap(resp: httpx.Response) -> Any:
        # Every HireAI endpoint returns the WebResult envelope {success, code, message, data}. A 401
        # from the security entrypoint may have an empty body — handle that too.
        try:
            body = resp.json()
        except ValueError:
            body = None
        if not isinstance(body, dict) or "success" not in body:
            raise HireAIError(
                f"HireAI backend returned HTTP {resp.status_code} with no result envelope",
                status=resp.status_code)
        if body.get("success"):
            return body.get("data")
        raise HireAIError(body.get("message") or "HireAI request failed",
                          code=body.get("code"), status=resp.status_code)

    async def list_agents(self, *, category: str = "", query: str = "", sort: str = "hot",
                          page: int = 0, size: int = 20) -> list:
        return await self._request("GET", "/api/catalogue/agents", params={
            "q": query, "category": category, "sort": sort, "page": page, "size": size})

    async def list_categories(self) -> list:
        return await self._request("GET", "/api/catalogue/categories")

    async def submit_routed(self, *, title: str, description: str, category: str, budget: float,
                            schema: str = "", contract: dict | None = None,
                            deadline_seconds: int | None = None,
                            items: list[str | dict] | None = None, ai_review: dict | None = None,
                            engagement_id: str = "", plan_id: str = "", template: str = "",
                            idempotency_key: str = "") -> dict:
        """Submit one routed task with optional explicit terms."""
        body = {"title": title, "description": description, "category": category, "budget": budget}
        if schema:
            body["outputSpec"] = _json_spec(schema)
        _planning(body, items, ai_review, engagement_id, plan_id, template)
        if category:
            body["category"] = category
        if contract is not None:
            body["contract"] = contract
        return await self._request(
            "POST", "/api/tasks", json=_with_deadline(body, deadline_seconds),
            extra_headers={"Idempotency-Key": idempotency_key or str(uuid.uuid4())})

    async def submit_direct(self, *, title: str, description: str, budget: float, agent_id: str,
                            deadline_seconds: int | None = None, contract: dict | None = None,
                            category: str = "", items: list[str | dict] | None = None, ai_review: dict | None = None,
                            engagement_id: str = "", plan_id: str = "", template: str = "",
                            idempotency_key: str = "") -> dict:
        body = {"title": title, "description": description, "budget": budget, "agentId": agent_id}
        _planning(body, items, ai_review, engagement_id, plan_id, template)
        if category:
            body["category"] = category
        if contract is not None:
            body["contract"] = contract
        return await self._request(
            "POST", "/api/tasks/direct", json=_with_deadline(body, deadline_seconds),
            extra_headers={"Idempotency-Key": idempotency_key or str(uuid.uuid4())})

    async def draft_contract(self, *, description: str, title: str = "", template: str = "",
                             schema: str = "", category: str = "", agent_id: str = "",
                             budget: float | None = None, contract: dict | None = None,
                             items: list[str | dict] | None = None, ai_review: dict | None = None,
                             engagement_id: str = "", deadline_seconds: int | None = None) -> dict:
        """The Contract the description would be held to, and how each requirement mapped. Creates
        nothing."""
        body: dict = {"description": description}
        if title:
            body["title"] = title
        if template:
            body["template"] = template
        if schema:
            body["outputSpec"] = _json_spec(schema)
        if agent_id:
            body["agentId"] = agent_id
        if category:
            body["category"] = category
        if budget is not None:
            body["budget"] = budget
        if contract is not None:
            body["contract"] = contract
        _planning(body, items, ai_review, engagement_id, "", template)
        return await self._request("POST", "/api/contracts/draft", json=_with_deadline(body, deadline_seconds))

    async def get_task(self, task_id: str) -> dict:
        return await self._request("GET", f"/api/tasks/{task_id}")

    async def get_task_result(self, task_id: str) -> dict:
        try:
            return await self._request("GET", f"/api/tasks/{task_id}/result")
        except HireAIError as exc:
            if exc.code == "NOT_FOUND":
                raise ResultNotReady() from exc
            raise


def _json_spec(schema: str) -> dict:
    """The output spec asking for a JSON result that conforms to `schema`."""
    return {"format": "JSON", "schema": schema}


def _with_deadline(body: dict, deadline_seconds: int | None) -> dict:
    """Adds the optional client deadline (seconds from submit); omitted entirely when not given."""
    if deadline_seconds is not None:
        body["deadlineSeconds"] = deadline_seconds
    return body


def _planning(body: dict, items: list[str | dict] | None, review: dict | None,
              engagement: str, plan: str, template: str) -> None:
    if engagement:
        if not body.get("agentId"):
            raise ValueError("An engagement requires a direct booking")
        body["engagementId"] = engagement
    if items is not None:
        if not 1 <= len(items) <= 1000:
            raise ValueError("items must contain 1–1000 entries")
        if review is not None:
            raise ValueError("AI Review is unavailable with items")
        for item in items:
            if isinstance(item, dict) and (not engagement or not item.get("sourceId")
                                           or set(item) - {"input", "sourceId"}):
                raise ValueError("Document items require sourceId and a direct engagement")
            value = item.get("input", "") if isinstance(item, dict) else item
            if not isinstance(value, str) or len(value) > 5000 or isinstance(item, str) and not value.strip():
                raise ValueError("Invalid item input")
        body["items"] = items
    if review is not None:
        body["aiReview"] = review
    if plan:
        body["planId"] = plan
    if template:
        body["template"] = template
