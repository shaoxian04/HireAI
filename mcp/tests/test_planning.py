import json

import pytest
import respx

from app.client import HireAIClient


@pytest.mark.parametrize("direct", [False, True])
@pytest.mark.parametrize("count", [0, 1, 2, 1000, 1001])
@pytest.mark.parametrize("explicit", [False, True])
@respx.mock
async def test_items_in_one_request(direct, count, explicit):
    client = HireAIClient("http://backend.test", "test")
    endpoint = "/api/tasks/direct" if direct else "/api/tasks"
    route = respx.post("http://backend.test" + endpoint).respond(200, json={"success": True, "data": {}})
    submit = client.submit_direct if direct else client.submit_routed
    args = {"agent_id": "abc"} if direct else {"category": "other"}
    items = [str(i) for i in range(count)]
    if explicit:
        args["contract"] = {"template": "text_basic", "version": 1}
    call = submit(title="Test", description="Translate", budget=1, items=items, **args)
    if count in (0, 1001):
        with pytest.raises(ValueError):
            await call
        assert not route.called
    else:
        await call
        assert route.call_count == 1
        body = json.loads(route.calls.last.request.content)
        assert body["items"] == items and "aiReview" not in body


async def test_status_relays_frozen_plan_and_item_results(monkeypatch):
    from app import server

    task = {"id": "task", "status": "RESOLVED", "contract": {"template": "text_basic"},
            "extraction": {"formatVersion": 2}, "items": [{"itemNo": 1}]}

    class Client:
        async def get_task(self, task_id):
            return task

    monkeypatch.setattr(server, "_client", Client)
    status = json.loads(await server.get_task_status("task"))
    for field in ("contract", "extraction", "items"):
        assert status[field] == task[field]
