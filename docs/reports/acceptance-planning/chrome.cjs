const { chromium } = require("playwright-core"),
  fs = require("fs"),
  assert = require("assert/strict"),
  crypto = require("crypto");
const [api, writer, ap] = fs
    .readFileSync(process.env.HIREAI_QA_DIR + "/server.txt", "utf8")
    .trim()
    .split(/\r?\n/),
  url = "http://127.0.0.1:3219";
const dir = process.env.HIREAI_QA_DIR + "/evidence";
fs.mkdirSync(dir, { recursive: true });
const mode = process.argv[2];
assert(/^http:\/\/localhost:\d+$/.test(api));
assert(["direct", "search", "paid-search", "invoice", "builder", "edge", "quality", "reload"].includes(mode));
(async () => {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: false,
    args: ["--no-first-run", "--disable-background-networking"],
  });
  console.log("Google Chrome", browser.version());
  const ctx = await browser.newContext({
    viewport: mode === "direct" ? { width: 390, height: 844 } : { width: 1370, height: 900 },
    colorScheme: mode === "direct" ? "dark" : "light",
  });
  const p = await ctx.newPage();
  p.setDefaultTimeout(20000);
  p.on("pageerror", (e) => console.log("page error", e.message.slice(0, 240)));
  p.on("console", (c) => {
    if (["warning", "error"].includes(c.type())) console.log("console", c.text().slice(0, 120));
  });
  let posted, preview;
  p.on("response", async (r) => {
    if (r.url().includes("/api/") && (r.status() >= 400 || r.request().method() === "POST")) {
      console.log(r.status(), new URL(r.url()).pathname);
      if (r.status() >= 400) console.log((await r.text().catch(() => "")).slice(0, 250));
      if (r.url().endsWith("/tasks/direct") && r.ok()) posted = (await r.json()).data;
      if (r.url().endsWith("/contracts/draft") && r.ok()) preview = (await r.json()).data;
    }
  });
  const b = (name) => p.getByRole("button", { name }),
    fill = async (t, d) => {
      await p.locator("#title").fill(t);
      await p.locator("#description").fill(d);
    };
  async function shot(name) {
    await p.evaluate(async () => {
      await document.fonts.ready;
      window.scrollTo({ top: 0, behavior: "instant" });
    });
    await p.waitForTimeout(180);
    const layout = await p.evaluate(() => [
      innerWidth,
      document.documentElement.scrollWidth,
      document.documentElement.dataset.theme,
    ]);
    console.log(name, layout);
    assert(layout[0] >= layout[1]);
    await p.screenshot({ path: dir + "/" + name + ".png", fullPage: true });
  }
  async function settle(batch = false) {
    await p.waitForURL(/\/tasks\/[0-9a-f-]+$/);
    await b(batch ? /Accept all 2/ : /Accept result/).waitFor({ timeout: 24000 });
    if (posted.contract.aiReview) await p.getByText("All met", { exact: true }).first().waitFor();
    assert.deepEqual(posted.contract, preview.contract);
    assert.deepEqual(posted.extraction.requirements, preview.extraction.requirements);
    await shot(mode + "-delivery");
    await b(batch ? /Accept all 2/ : /Accept result/).click();
    await b(/Accept and release/).click();
    await b(/Download receipt/i)
      .first()
      .waitFor({ timeout: 15000 });
    await shot(mode + "-settled");
    const download = p.waitForEvent("download");
    await b(/Download receipt/i)
      .first()
      .click();
    const receipt = JSON.parse(fs.readFileSync(await (await download).path(), "utf8"));
    const keys = await (await fetch(api + "/api/receipt-keys")).json();
    const jwk = (keys.keys || keys.data.keys).find((k) => k.kid === receipt.signature.keyId);
    const pub = crypto.createPublicKey({ format: "jwk", key: jwk });
    const canonical = (v) =>
      v && typeof v === "object"
        ? Array.isArray(v)
          ? v.map(canonical)
          : Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, canonical(v[k])]),
            )
        : v;
    const verify = (v) =>
      crypto.verify(
        null,
        Buffer.from(JSON.stringify(canonical(v))),
        pub,
        Buffer.from(receipt.signature.value, "base64url"),
      );
    assert(verify(receipt.receipt));
    assert(!verify({ ...receipt.receipt, issuedAt: "changed" }));
    assert.deepEqual(receipt.receipt.contract.policy, posted.contract.policy);
    const digest = crypto
      .createHash("sha256")
      .update(JSON.stringify(canonical(posted.contract)))
      .digest("hex");
    assert.equal(digest, receipt.receipt.contract.sha256);
    console.log("receipt + tamper + hash PASS", receipt.receipt.settlement.outcome, posted.id);
    fs.writeFileSync(dir + "/" + mode + "-receipt.json", JSON.stringify(receipt, null, 2));
    fs.writeFileSync(dir + "/public-keys.json", JSON.stringify(keys, null, 2));
  }
  try {
    await p.goto(url + "/login");
    await p.locator("#email").fill(mode === "builder" ? "builder@hireai.local" : "client@hireai.local");
    await p.locator("#password").fill("DemoPass123!");
    await p.locator("#password").press("Enter");
    await p.waitForURL(mode === "builder" ? "**/builder" : "**/client");
    if (mode === "builder") {
      await p.goto(url + "/builder/agents/new");
      await p.locator("#name").fill("Harbor copy");
      await p.getByText("Summarisation", { exact: true }).click();
      await p.locator("#webhookUrl").fill("https://example.com/work");
      await p.getByLabel(/Choose a template and default/).check();
      await p.locator("#output-terms").selectOption("text_basic@1");
      await p.locator("#term-max_length").fill("350");
      await p.locator("#delivery").fill("One concise plain-text note");
      await p.getByLabel(/Accept AI Review/).check();
      await p.getByLabel(/Accept custom windows/).check();
      await p.getByText("Offer and additional output types").click();
      await shot("builder-offer");
      const register = p.waitForResponse(
        (r) => r.url().endsWith("/api/agents") && r.request().method() === "POST",
      );
      await b(/^Register agent$/).click();
      const agent = (await (await register).json()).data;
      assert.equal(agent.currentVersion.defaultContract.params.max_length, 350);
      assert.equal(agent.currentVersion.offer.acceptsAiReview, true);
      await p.goto(url + "/builder/agents/" + agent.id);
      await p.getByRole("tab", { name: "Pricing" }).click();
      await b(/Edit offer/).click();
      await p.locator("#term-max_length").fill("450");
      await shot("builder-edit");
      const publish = p.waitForResponse((r) => r.url().endsWith("/versions") && r.request().method() === "POST");
      await b(/Publish version/).click();
      assert.equal((await (await publish).json()).data.currentVersion.defaultContract.params.max_length, 450);
      await p.getByText("Published", { exact: true }).waitFor();
      await shot("builder-published");
    }
    if (mode === "quality") {
      await p.goto(url + "/client/agents/" + writer + "/book");
      await fill("Agent response", "Use a warm tone.");
      await p.locator("#description").press("Tab");
      console.log("focus", await p.evaluate(() => document.activeElement.tagName));
      await p.route("**/api/contracts/draft", async (r) => {
        await new Promise((resolve) => setTimeout(resolve, 1300));
        await r.continue();
      });
      await b(/Preview booking/).click();
      await shot("loading");
      await b(/Book and freeze/).waitFor();
      await b(/Book and freeze/).focus();
      assert(await b(/Book and freeze/).evaluate((el) => el.matches(":focus")));
      console.log(
        "contrast",
        await p.getByText("Automatic", { exact: true }).count(),
        await b(/Book and freeze/).evaluate((el) => [
          getComputedStyle(el).color,
          getComputedStyle(el).backgroundColor,
          getComputedStyle(el).outline,
        ]),
      );
      await shot("light-focus");
      await p.setViewportSize({ width: 360, height: 780 });
      await shot("narrow-light");
      await p.emulateMedia({ colorScheme: "dark" });
      await p.reload();
      await fill("Welcome note", "Use a warm tone. Under 500 characters. Guarantee one million views next month.");
      await p.getByLabel("Add AI Review").check();
      await b(/Preview booking/).click();
      await b(/Book and freeze/).waitFor();
      console.log(
        "dark contrast",
        await b(/Book and freeze/).evaluate((el) => [
          getComputedStyle(el).color,
          getComputedStyle(el).backgroundColor,
        ]),
      );
      await shot("narrow-dark");
    } else if (mode === "edge") {
      await p.goto(url + "/client/tasks/new");
      await fill("Short welcome", "Use a warm tone. Under 500 characters.");
      await p.getByRole("combobox", { name: /category/i }).fill("translation");
      await p.getByRole("option", { name: /Translation/i }).click();
      await b(/Find agents/).click();
      await p.getByRole("dialog").waitFor();
      await shot("no-match");
      await p.keyboard.press("Escape");
      await p.goto(url + "/client/agents/" + writer + "/book");
      await fill("Retry demo", "Use a warm tone.");
      await b(/Preview booking/).click();
      await p.getByRole("alert").first().waitFor();
      await shot("provider-error");
      await fill("Short welcome", "Use a warm tone. Under 500 characters.");
      await p.getByText("Advanced output terms").click();
      await p.locator("#output-terms").selectOption("text_basic@1");
      await p.locator("#term-max_length").fill("300");
      await b(/Preview booking/).click();
      await p.getByRole("alert").first().waitFor();
      await shot("conflict");
      await p.locator("#term-max_length").fill("499");
      await b(/Preview booking/).click();
      await b(/Book and freeze/).waitFor();
      await shot("manual");
      await p.locator("#description").fill("Use a warm tone. Welcome our readers.");
      assert.equal(await b(/Book and freeze/).count(), 0);
      await b(/Preview booking/).click();
      await b(/Book and freeze/).waitFor();
      await shot("edited");
      console.log("waiting for server expiry");
      await p.waitForTimeout(184000);
      await b(/Book and freeze/).click();
      await p.getByText(/plan expired/i).waitFor();
      await shot("expired");
    } else if (mode === "direct") {
      await p.goto(url + "/client/agents/" + writer + "/book");
      await fill(
        "Welcome note",
        "Write a welcome note. Under 500 characters. Use a warm tone. Guarantee one million views next month.",
      );
      await p.getByLabel("Add AI Review").check();
      await b(/Preview booking/).click();
      await b(/Book and freeze/).waitFor();
      await b(/^Remove$/).click();
      await p.getByText(/Add an observable criterion/).waitFor();
      await shot("review-declined");
      await b(/^Restore$/).click();
      await b(/Book and freeze/).waitFor();
      await p.locator("#r2").fill("Use a warm and welcoming tone");
      await b(/Book and freeze/).waitFor();
      assert.equal(preview.contract.aiReview.criteria[0], "Use a warm and welcoming tone");
      await b(/Book and freeze/).focus();
      await shot("direct-plan");
      await b(/Book and freeze/).click();
      await settle();
    } else if (mode === "search" || mode === "paid-search" || mode === "reload") {
      await p.goto(url + "/client/tasks/new");
      await fill("Welcome series", "Write a welcome note. Use a warm tone.");
      await p.getByRole("combobox", { name: /category/i }).fill("Summar");
      await p.getByRole("option", { name: /Summar/i }).click();
      if (mode === "paid-search") await p.getByLabel("Add AI Review").check();
      await b(/Find agents/).click();
      await b(/^Select$/)
        .first()
        .waitFor();
      await shot("shortlist");
      await b(/^Select$/)
        .first()
        .click();
      await b(/Confirm & book/).waitFor();
      await shot(mode + "-plan");
      if (mode === "reload") {
        let key, serverTask;
        await p.route("**/api/tasks/direct", async (route) => {
          if (key) {
            assert.equal(route.request().headers()["idempotency-key"], key);
            return route.continue();
          }
          key = route.request().headers()["idempotency-key"];
          const res = await route.fetch();
          serverTask = (await res.json()).data.id;
          await route.abort();
        });
        await b(/Confirm & book/).click();
        await p.getByRole("alert").first().waitFor();
        await p.reload();
        await b(/Retry last booking/).waitFor();
        await shot("recover");
        await b(/Retry last booking/).click();
        await p.waitForURL("**/tasks/" + serverTask);
        console.log("reload replay original task", serverTask);
      } else await b(/Confirm & book/).click();
      await settle();
    } else if (mode === "invoice") {
      await p.goto(url + "/client/agents/" + ap + "/book");
      await fill("Invoice register", "Extract the two supplier invoices faithfully.");
      await p.getByText(/Attach confidential documents/).click();
      await b(/Start an Engagement|Upload documents/)
        .first()
        .waitFor();
      if (
        (await p.getByText(/I consent/).isVisible({ timeout: 3000 })) ||
        (await b(/Start an Engagement/).count())
      ) {
        await p.getByLabel(/I consent/).check();
        await b(/Start an Engagement/).click();
      }
      await b(/Upload documents/).waitFor();
      if (!(await p.getByLabel("Send INV-1.txt as an Item").count()))
        await p
          .locator("input[type=file]")
          .setInputFiles(
            [1, 2].map((i) => ({
              name: "INV-" + i + ".txt",
              mimeType: "text/plain",
              buffer: Buffer.from("Acme Supplies Ltd • INV-" + i + " • GBP 120 + VAT 24 = 144"),
            })),
          );
      for (const i of [1, 2])
        await p
          .getByLabel("Send INV-" + i + ".txt as an Item")
          .first()
          .check();
      await b(/Preview booking/).click();
      await b(/Book and freeze/).waitFor();
      await shot("invoice-plan");
      await b(/Book and freeze/).click();
      await settle(true);
    }
  } catch (e) {
    console.log(
      "ERROR",
      e.message.slice(0, 650),
      p.url(),
      mode === "builder" ? "" : (await p.locator("body").innerText()).slice(-1050),
    );
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
