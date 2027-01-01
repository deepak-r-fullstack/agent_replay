// The demo in a real browser, desktop and phone: a run that looks fine is marked "Worth checking", the panel points at the
// step where it went wrong, and a fix is tried from there. Then a run from another program arrives over OpenTelemetry.
// Run: npm run check:hidden-mistakes   Screenshots: checks/screenshots/<desktop|phone>/
// TEST_MONGO_URI uses a MongoDB you already have; without it an in-memory one is started. CHROME_PATH uses an installed Chrome.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { chromium } from "playwright";

const require = createRequire(new URL("../server/package.json", import.meta.url));
const { MongoMemoryServer } = require("mongodb-memory-server");
const memory = process.env.TEST_MONGO_URI ? null : await MongoMemoryServer.create();
const mongo = new URL(process.env.TEST_MONGO_URI || memory.getUri());
mongo.pathname = `/agentreplay_check_${Date.now()}`;

const port = process.env.LOCAL_BROWSER_PORT || "4182";
const url = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ["server/dist/server.js"], {
  env: { ...process.env, NODE_ENV: "local", PORT: port, MONGO_URI: mongo.href, DEMO_MODE: "true", DEMO_AUTO_RESET: "true", LLM_PROVIDER: "demo" },
  stdio: ["ignore", "ignore", "inherit"],
});

let browser;
try {
  for (let attempt = 0; attempt < 80 && !(await fetch(`${url}/api/health`).then((res) => res.ok, () => false)); attempt++) await new Promise((resolve) => setTimeout(resolve, 250));
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });

  for (const [name, viewport] of Object.entries({ desktop: { width: 1440, height: 1000 }, phone: { width: 390, height: 844 } })) {
    const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const dir = `checks/screenshots/${name}`;
    await mkdir(dir, { recursive: true });
    const noOverflow = async (where) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${name}, ${where}: no sideways overflow`);

    // 1. The list: the wrong refund ended as "Done", and is still marked.
    await page.goto(url);
    await page.getByRole("button", { name: "Try the demo" }).click();
    const wrongRun = page.getByRole("link", { name: /Refund request, order 1042(?! \(fork\))/ }).first();
    await wrongRun.waitFor();
    await page.getByRole("link", { name: /Where is my order/ }).first().waitFor();
    await page.locator("select").filter({ has: page.locator("option[value=check]") }).selectOption("check");
    await page.getByRole("link", { name: /Where is my order/ }).first().waitFor({ state: "detached" }); // runs with nothing to check are gone
    assert.match(await wrongRun.innerText(), /Worth checking/);
    await noOverflow("runs");
    await page.screenshot({ path: `${dir}/runs-worth-checking.png` });

    // 2. The run: where it went wrong, and a fix tried from the step after it.
    await wrongRun.click();
    await page.getByText("It asked about order 1042, but got order 1041").waitFor();
    await page.getByText("After that, steps 2, 3 and 4 did the same.").waitFor();
    await noOverflow("replay");
    await page.screenshot({ path: `${dir}/hidden-mistake.png` });
    await page.getByRole("button", { name: "Try a fix from step 2" }).click();
    const question = page.getByRole("textbox").first();
    await question.fill("Customer asks for a refund for order 1042. Order data: order 1042, total ₹2,400.");
    await page.getByRole("button", { name: /Run the fork|Run fork|Start the fork|Run it/ }).click();
    await page.waitForURL(/\/compare/);
    await page.goto(page.url().replace("/compare", ""));
    await page.getByText("The new AI answers were checked for hidden mistakes, and none were found.", { exact: false }).waitFor();
    await page.screenshot({ path: `${dir}/fixed-fork.png` });

    // 3. A LangGraph program (recorded earlier, see server/tests/fixtures) sends its run over OpenTelemetry.
    await page.goto(`${url}/apps`);
    await page.getByLabel("Add an app").fill(`LangGraph agent (${name})`);
    await page.getByRole("button", { name: "Add app" }).click();
    await page.getByText(/My app is in Python, or already uses OpenTelemetry/).click();
    const settings = await page.getByText("OTEL_EXPORTER_OTLP_ENDPOINT").innerText();
    assert.ok(settings.includes(`${url}/api/ingest/otlp`));
    await noOverflow("apps");
    await page.screenshot({ path: `${dir}/opentelemetry-settings.png` });
    const key = /x-api-key=(ar_[0-9a-f]{48})/.exec(settings)[1];
    const sent = await fetch(`${url}/api/ingest/otlp/v1/traces`, { method: "POST", headers: { "x-api-key": key, "content-type": "application/x-protobuf" }, body: await readFile("server/tests/fixtures/langgraph-trace.bin") });
    assert.equal(sent.status, 200);
    await page.goto(`${url}/runs?q=LangGraph`);
    await page.getByRole("link", { name: /LangGraph/ }).first().click();
    await page.getByText("It asked about order 1042, but got order 1041").waitFor();
    await noOverflow("OpenTelemetry run");
    await page.screenshot({ path: `${dir}/opentelemetry-run.png` });

    assert.deepEqual(errors, [], `${name}: no browser errors`);
    console.log(`${name}: hidden mistake, fix and OpenTelemetry run passed`);
    await context.close();
  }
} finally {
  if (browser) await browser.close();
  server.kill("SIGTERM");
  if (memory) await memory.stop();
}
