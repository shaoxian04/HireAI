import asyncio
import os
import sys
import json
import uuid
from pathlib import Path
import httpx
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

base, writer, invoices = (
    (Path(os.environ["HIREAI_QA_DIR"]) / "server.txt").read_text().splitlines()
)
assert base.startswith("http://localhost:") and base[17:].isdigit()
http = httpx.Client(base_url=base + "/api/", timeout=15)


def post(path, body, **kw):
    res = http.post(path, json=body, **kw)
    if res.status_code != 200:
        raise RuntimeError(res.status_code, res.text[:350])
    return res.json()["data"]


jwt = post("auth/login", dict(email="client@hireai.local", password="DemoPass123!"))[
    "token"
]
http.headers["Authorization"] = "Bearer " + jwt
key = post("keys", dict(name="Planning QA"))["rawKey"]
http.headers["Authorization"] = "ApiKey " + key


def status(id):
    return http.get("tasks/" + id).json()["data"]


async def main():
    args = StdioServerParameters(
        command=sys.executable,
        args=["-m", "app.server"],
        env=dict(os.environ, HIREAI_API_KEY=key, HIREAI_API_BASE_URL=base),
    )
    async with (
        stdio_client(args) as (read, write),
        ClientSession(read, write) as client,
    ):
        await client.initialize()

        async def invoke(body, tool="submit_task", bad=False):
            result = await client.call_tool(tool, body)
            message = result.content[0].text
            if bad:
                print("rejected", result.isError, message[:115])
                assert result.isError or message.startswith("Error")
                return
            assert not result.isError, message[:350]
            return json.loads(message)

        ids = []
        for direct in [True, False]:
            route = dict(agent_id=writer) if direct else dict(category="summarisation")
            brief = dict(
                title="Welcome", description="Use a warm tone", budget=10, **route
            )
            for items in [None, ["A"], ["First", "Second"]]:
                request = dict(brief)
                if items:
                    request.update(
                        items=items,
                        contract=dict(template="text_basic", version=1, params={}),
                    )
                result = await invoke(request)
                print("booked", direct, items, result["task_id"])
                ids.append(result["task_id"])
            opt = dict(brief, ai_review=dict(automatic=True, maxFee=1))
            draft = await invoke(opt, "draft_contract")
            idem = str(uuid.uuid4())
            bought = dict(opt, plan_id=draft["planId"], idempotency_key=idem)
            result = await invoke(bought)
            assert (await invoke(bought))["task_id"] == result["task_id"]
            assert result["contract"] == draft["contract"]
            print("review", direct, result["contract"]["aiReview"])
            ids.append(result["task_id"])
            for changes in [
                dict(items=[]),
                dict(items=["x"] * 1001),
                dict(items=["A"], ai_review=dict(automatic=True, maxFee=1)),
                dict(
                    items=[dict(sourceId=str(uuid.uuid4()))],
                    engagement_id=str(uuid.uuid4()),
                ),
            ]:
                await invoke(dict(brief, **changes), bad=True)
        for _ in range(35):
            states = [status(i)["status"] for i in ids]
            if all(x == "RESOLVED" for x in states):
                break
            await asyncio.sleep(1)
        print("final", states)
        assert all(x == "RESOLVED" for x in states)
        request = dict(
            title="Cover",
            description="1024 by 1024",
            budget=10,
            category="other",
            contract=dict(
                template="image_generation", version=1, params=dict(width=2048)
            ),
        )
        error = http.post("tasks", json=request)
        print("conflict", error.status_code, error.json()["code"])
        assert error.json()["code"] == "REQUIREMENT_CONFLICT"
        bought = post(
            "tasks",
            dict(
                title="Short note",
                category="summarisation",
                budget=10,
                description="Use a warm tone. Under 500 characters. Guarantee one million views next month.",
                aiReview=dict(automatic=True, maxFee=1),
            ),
        )
        assert bought["contract"]["params"] == {"max_length": 499}
        print(
            "one call",
            bought["id"],
            [r["method"] for r in bought["extraction"]["requirements"]],
        )


asyncio.run(main())
