const { chromium } = require("playwright-core");
const fs = require("node:fs"),
  assert = require("node:assert/strict"),
  crypto = require("node:crypto");
const root = process.env.HIREAI_QA_DIR,
  mode = process.argv[2];
const [api, writer] = fs
  .readFileSync(root + "/server.txt", "utf8")
  .trim()
  .split(/\r?\n/);
const imageAgent = fs.readFileSync(root + "/image.txt", "utf8").trim();
const url = "http://127.0.0.1:3219",
  dir = root + "/evidence";
assert(/^http:\/\/localhost:\d+$/.test(api));
const configs = {
  text: [
    "Welcome note",
    "Write a friendly greeting in English under 500 characters. Guarantee one million views next month.",
  ],
  image: ["Coffee artwork", "Generate a 1024×1024 PNG of a coffee cup with a minimalist composition."],
  conflict: ["Coffee artwork", "Generate a 1024×1024 PNG of a coffee cup with a minimalist composition."],
  plain: ["Short welcome", "Write a friendly welcome message under 200 characters."],
  machine: ["Mandatory name", 'Write a short greeting under 300 characters. Mention the exact name "Sofia".'],
  negative: [
    "Greeting for a member",
    'Write a short greeting under 300 characters. Mention the exact name "Sofia".',
  ],
};
assert(configs[mode]);
fs.mkdirSync(dir, { recursive: true });
const [title, description] = configs[mode],
  isImage = mode === "image" || mode === "conflict",
  review = mode !== "plain" && mode !== "conflict";
const canonical = (val) =>
  val && typeof val === "object"
    ? Array.isArray(val)
      ? val.map(canonical)
      : Object.fromEntries(
          Object.keys(val)
            .sort()
            .map((k) => [k, canonical(val[k])]),
        )
    : val;
const bytes = (v) => Buffer.from(JSON.stringify(canonical(v)));
const cents = (n) => Math.round(Number(n) * 100);
const events = () =>
  fs
    .readFileSync(root + "/backend.log", "utf8")
    .split(/\r?\n/)
    .filter((l) => l.includes("OpenAI ") && l.includes(" completed model="))
    .map((l) => l.slice(l.indexOf("OpenAI ")));
(async () => {
  const chrome = await chromium.launch({
    channel: "chrome",
    headless: false,
    args: ["--no-first-run", "--disable-background-networking"],
  });
  const ctx = await chrome.newContext({
    viewport: isImage ? { width: 1360, height: 920 } : { width: 390, height: 844 },
    colorScheme: isImage ? "light" : "dark",
  });
  const p = await ctx.newPage();
  const start = events().length;
  const state = { chrome: chrome.version(), mode, title, description, network: [], browserErrors: [] };
  console.log("Chrome", state.chrome, mode);
  p.setDefaultTimeout(22000);
  p.on("pageerror", (err) => state.browserErrors.push(err.message.slice(0, 160)));
  p.on("response", (r) => {
    if (r.url().includes("/api/") && (r.status() >= 400 || r.request().method() === "POST"))
      state.network.push([new URL(r.url()).pathname, r.status()]);
  });
  const b = (name) => p.getByRole("button", { name });
  async function shot(suffix) {
    await p.evaluate(async () => {
      await document.fonts.ready;
      window.scrollTo({ top: 0, behavior: "instant" });
    });
    await p.waitForTimeout(170);
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await p.screenshot({ path: dir + "/" + mode + "-" + suffix + ".png", fullPage: true });
  }
  async function collect(path, act) {
    const waiting = p.waitForResponse((r) => r.url().endsWith("/api/" + path) && r.request().method() === "POST", {
      timeout: 40000,
    });
    await act();
    const resp = await waiting,
      body = await resp.json();
    if (!resp.ok()) throw Error(resp.status() + " " + body.code + " " + body.message);
    return body.data;
  }
  let get;
  try {
    await p.goto(url + "/login");
    await p.locator("#email").fill("client@hireai.local");
    await p.locator("#password").fill("DemoPass123!");
    const login = await collect("auth/login", () => p.locator("#password").press("Enter"));
    await p.waitForURL("**/client");
    get = async (path) => {
      const r = await ctx.request.get(url + "/api/" + path, {
        headers: { Authorization: "Bearer " + login.token },
      });
      if (!r.ok()) throw Error("read " + path + " " + r.status());
      return (await r.json()).data;
    };
    state.before = await get("wallet");
    if (mode === "machine") {
      const minted = await ctx.request.post(url + "/api/keys", {
        headers: { Authorization: "Bearer " + login.token },
        data: { name: "Live isolated QA" },
      });
      assert(minted.ok());
      const key = (await minted.json()).data.rawKey;
      const order = {
        title,
        description,
        budget: 10,
        agentId: writer,
        aiReview: { criteria: ["The result explicitly addresses the reader by the name Sofia."], maxFee: 1 },
      };
      const headers = { Authorization: "ApiKey " + key, "Idempotency-Key": crypto.randomUUID() };
      const create = async () => {
        const r = await ctx.request.post(url + "/api/tasks/direct", { data: order, headers });
        if (!r.ok()) throw Error((await r.json()).message);
        return (await r.json()).data;
      };
      const created = await create();
      state.id = created.id;
      assert.equal((await create()).id, created.id);
      assert.equal(created.contract.params.max_length, 299);
      assert.equal(created.contract.aiReview.fee, 0.2);
      await p.goto(url + "/client/tasks/" + created.id);
      await p.getByText("None met", { exact: true }).first().waitFor({ timeout: 85000 });
      await b(/Download receipt/i)
        .first()
        .waitFor({ timeout: 20000 });
      const result = (state.settled = await get("tasks/" + created.id));
      assert.equal(result.status, "RESOLVED");
      assert.equal(result.resolution, "REJECTED");
      assert.equal(Number(result.refundAmount), 10);
      assert.deepEqual(result.contract, created.contract);
      state.review = await get("tasks/" + created.id + "/ai-review");
      assert.equal(state.review.decisive, true);
      assert.equal(state.review.rulingCategory, "NOT_FULFILLED");
      assert.equal(state.review.verdicts[0].passed, false);
      state.final = await get("wallet");
      assert.equal(cents(state.before.availableBalance - state.final.availableBalance), 20);
      assert.equal(state.final.escrowBalance, state.before.escrowBalance);
      assert.equal(await p.getByText(/you still decide|before deciding|sets no acceptance criteria/).count(), 0);
      await shot("refund");
      const download = p.waitForEvent("download");
      await b(/Download receipt/i)
        .first()
        .click();
      const envelope = JSON.parse(fs.readFileSync(await (await download).path(), "utf8"));
      assert.equal(
        envelope.receipt.contract.sha256,
        crypto.createHash("sha256").update(bytes(result.contract)).digest("hex"),
      );
      assert.equal(envelope.receipt.settlement.refunded, "10.00");
      fs.writeFileSync(dir + "/machine-receipt.json", JSON.stringify(envelope, null, 2));
      assert(!state.network.some(([, status]) => status >= 400));
      assert.equal(
        events()
          .slice(start)
          .filter((e) => e.includes("review completed")).length,
        1,
      );
      console.log("DECISIVE REFUND", result.id, state.review.model, result.refundAmount);
      return;
    }
    await p.goto(url + (isImage ? "/client/tasks/new" : "/client/agents/" + writer + "/book"));
    await p.locator("#title").fill(title);
    await p.locator("#description").fill(description);
    if (isImage) {
      await p.getByRole("combobox", { name: /category/i }).fill("image");
      await p.getByRole("option", { name: /Image/i }).first().click();
      if (mode === "conflict") {
        await p.getByText("Advanced output terms").click();
        await p.locator("#output-terms").selectOption("image_generation@1");
        await p.locator("#term-width").fill("2048");
      }
    }
    if (review) await p.getByLabel("Add AI Review").check();
    const first = (state.draft = await collect("contracts/draft", () =>
      b(isImage ? /Find agents/ : /Preview booking/).click(),
    ));
    console.log(
      "DRAFT",
      JSON.stringify(first.contract),
      JSON.stringify(first.extraction.requirements),
      first.conflicts,
    );
    assert.equal(first.contract.template, isImage ? "image_generation" : "text_basic");
    if (mode === "conflict") {
      assert(!first.extraction.requirements.some(r => r.origin === "DEFAULT" && r.params?.height));
      await p.getByRole("alert").first().waitFor();
      await shot("blocked");
      assert(first.conflicts.join(" ").includes("2048") && first.conflicts.join(" ").includes("1024"));
      assert.equal(await b(/Confirm & book/).count(), 0);
      assert.deepEqual(await get("wallet"), state.before);
      assert(!state.network.some(([path]) => path.endsWith("match-preview") || path.endsWith("tasks/direct")));
      console.log("BLOCKED as intended");
      return;
    }
    assert.equal(first.extraction.selectionOrigin, "INFERRED");
    const req = first.extraction.requirements;
    for (const r of req.filter((r) => r.classification === "SEMANTIC")) {
      assert(
        description.toLowerCase().includes(r.text.toLowerCase()),
        "unrequested semantic criterion " + r.text,
      );
    }
    if (mode !== "text") assert(!req.some((r) => /English/i.test(r.text)));
    if (!isImage) assert.equal(first.contract.params.min_length, undefined);
    if (isImage) {
      assert.equal(first.contract.params.width, 1024);
      assert.equal(first.contract.params.height, 1024);
      assert.deepEqual(first.contract.params.formats, ["image/png"]);
      assert.equal(first.contract.aiReview.criteria.length, 2);
      assert.equal(first.quote.sizeBasis, "PIXELS");
      assert.equal(first.quote.size, 1048576);
      assert.match(first.contract.aiReview.criteria.join(" "), /cup/i);
      assert.match(first.contract.aiReview.criteria.join(" "), /minimal/i);
    } else {
      assert.equal(first.contract.params.max_length, mode === "plain" ? 199 : mode === "negative" ? 299 : 499);
      if (mode === "text") {
        assert(req.some((r) => /million/i.test(r.text) && r.method === "UNVERIFIED"));
        const crit = first.contract.aiReview.criteria.join(" ");
        assert.match(crit, /greeting/i);
        assert.match(crit, /friendly/i);
        assert.match(crit, /English/i);
        assert.doesNotMatch(crit, /million|500/i);
      }
    }
    let bound = first;
    if (mode === "text") {
      const toggle = p.getByLabel("Add AI Review");
      const free = await collect("contracts/draft", () => toggle.uncheck());
      assert(!free.contract.aiReview);
      assert.deepEqual(free.contract.params, first.contract.params);
      assert(free.extraction.requirements.every(r => r.method !== "AI_REVIEW"));
      assert.deepEqual(await get("wallet"), state.before);
      state.withoutReview = free.contract;
      bound = state.bound = await collect("contracts/draft", () => toggle.check());
      assert.deepEqual(bound.contract, first.contract);
      assert.deepEqual(bound.extraction, first.extraction);
    }
    if (isImage) {
      await b(/^Select$/)
        .first()
        .waitFor();
      await shot("shortlist");
      bound = state.bound = await collect("contracts/draft", () =>
        b(/^Select$/)
          .first()
          .click(),
      );
      assert.deepEqual(bound.contract, first.contract);
      assert.equal(bound.quote.conditional, false);
    }
    const plan = bound.contract,
      fee = plan.aiReview?.fee ?? 0;
    if (review) {
      assert.equal(cents(fee), (10 + 10 * plan.aiReview.criteria.length) * (isImage ? 2 : 1));
      assert.equal(fee, bound.quote.fee);
      assert.equal(bound.quote.available, true);
      assert(fee <= bound.quote.maxFee);
      for (const r of req.filter((r) => r.method === "AI_REVIEW"))
        assert.equal(plan.aiReview.criteria[r.criterionIndex], r.criterion);
    } else assert(!plan.aiReview);
    const submit = b(isImage ? /Confirm & book/ : /Book and freeze/);
    await submit.waitFor();
    await shot("plan");
    if (isImage) {
      assert(await p.getByText("Image dimensions · 1024 × 1024 px", { exact: true }).count());
      assert(await p.getByText("Image format · PNG", { exact: true }).count());
    }
    assert.deepEqual(await get("wallet"), state.before);
    const posted = await collect("tasks/direct", () => submit.click());
    state.id = posted.id;
    assert.deepEqual(posted.contract, plan);
    assert.deepEqual(posted.extraction, first.extraction);
    await p.waitForURL("**/tasks/" + posted.id);
    await b(/Accept result/).waitFor({ timeout: 60000 });
    if (review) {
      await p
        .getByText(/^(All met|Some met|None met)$/)
        .first()
        .waitFor({ timeout: 85000 });
      const verdict = (state.review = await get("tasks/" + posted.id + "/ai-review"));
      console.log("VERDICT", JSON.stringify(verdict));
      assert.equal(verdict.status, "COMPLETED");
      assert.equal(verdict.decisive, false);
      assert.equal(verdict.fee, fee);
      assert.deepEqual(verdict.criteria, plan.aiReview.criteria);
      assert.deepEqual(
        verdict.verdicts.map((v) => v.criterion),
        plan.aiReview.criteria,
      );
      assert.match(verdict.model, /^gpt-/);
      if (mode === "negative") {
        assert(verdict.verdicts.some((v) => !v.passed && /Sofia/i.test(v.criterion)));
        assert(verdict.verdicts.some((v) => v.passed && /greeting/i.test(v.criterion)));
        assert.equal(verdict.rulingCategory, "PARTIALLY_FULFILLED");
      }
      else assert(verdict.verdicts.every((v) => v.passed));
    }
    const task = (state.task = await get("tasks/" + posted.id));
    assert.equal(task.agentId, isImage ? imageAgent : writer);
    assert.equal(task.status, "PENDING_REVIEW");
    assert.deepEqual(task.contract, plan);
    assert.deepEqual(task.extraction, posted.extraction);
    state.inspection = await get("tasks/" + posted.id + "/validation");
    assert.equal(state.inspection.verdict, "PASS");
    assert(state.inspection.checks.every((c) => c.passed));
    for (const r of req.filter((r) => r.mapped)) assert(state.inspection.checks.some((c) => c.rule === r.check));
    state.pending = await get("wallet");
    assert.equal(cents(state.before.availableBalance - state.pending.availableBalance), 1000 + cents(fee));
    assert.equal(cents(state.pending.escrowBalance - state.before.escrowBalance), 1000);
    if (review) assert.equal(await p.getByText(/sets no acceptance criteria/i).count(), 0);
    await shot("review");
    await b(/Accept result/).click();
    await b(/Accept and release/).click();
    await b(/Download receipt/i)
      .first()
      .waitFor({ timeout: 30000 });
    const done = (state.settled = await get("tasks/" + posted.id));
    assert.equal(done.status, "RESOLVED");
    assert.equal(done.resolution, "ACCEPTED");
    assert.deepEqual(done.contract, plan);
    assert.deepEqual(done.extraction, posted.extraction);
    state.final = await get("wallet");
    assert.equal(state.final.escrowBalance, state.before.escrowBalance);
    assert.equal(cents(state.before.availableBalance - state.final.availableBalance), 1000 + cents(fee));
    if (review) {
      await p.getByText(/This report was advisory/).waitFor();
      assert.equal(await p.getByText(/you still decide|before deciding/).count(), 0);
    }
    await shot("settled");
    const download = p.waitForEvent("download");
    await b(/Download receipt/i)
      .first()
      .click();
    const receipt = JSON.parse(fs.readFileSync(await (await download).path(), "utf8"));
    const keys = await (await fetch(api + "/api/receipt-keys")).json();
    const jwk = keys.keys.find((k) => k.kid === receipt.signature.keyId);
    const pub = crypto.createPublicKey({ format: "jwk", key: jwk });
    const verify = (v) => crypto.verify(null, bytes(v), pub, Buffer.from(receipt.signature.value, "base64url"));
    const body = receipt.receipt;
    assert(verify(body));
    assert(!verify({ ...body, issuedAt: "changed" }));
    assert.deepEqual(body.contract.policy, plan.policy);
    assert.equal(crypto.createHash("sha256").update(bytes(plan)).digest("hex"), body.contract.sha256);
    assert.equal(body.checks.verdict, "PASS");
    assert.deepEqual(body.checks.results.map(c => c.rule), state.inspection.checks.map(c => c.rule));
    assert.equal(body.settlement.paid, "8.50");
    assert.equal(body.settlement.commission, "1.50");
    if (review)
      assert.deepEqual(
        body.aiReview.verdicts,
        state.review.verdicts.map(({ criterion, passed }) => ({ criterion, passed })),
      );
    fs.writeFileSync(dir + "/" + mode + "-receipt.json", JSON.stringify(receipt, null, 2));
    fs.writeFileSync(dir + "/public-keys.json", JSON.stringify(keys, null, 2));
    assert.deepEqual(state.browserErrors, []);
    assert(!state.network.some(([, status]) => status >= 400));
    assert.equal(
      events()
        .slice(start)
        .filter((e) => e.includes("review completed")).length,
      review ? 1 : 0,
    );
    assert(
      events()
        .slice(start)
        .filter((e) => e.includes("interpretation completed")).length <= 1,
    );
    console.log("VERIFIED", posted.id, "net paid", 10 + fee);
  } catch (e) {
    console.log("ERROR", e.message.slice(0, 550), p.url());
    if (!p.url().includes("/login")) await shot("error").catch(() => {});
    process.exitCode = 1;
  } finally {
    state.providerCalls = events().slice(start);
    console.log(state.network, state.providerCalls);
    fs.writeFileSync(dir + "/" + mode + "-run.json", JSON.stringify(state, null, 2));
    await chrome.close();
  }
})();
