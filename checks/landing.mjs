// Looks at the landing page (the signed-out screen) in a real browser on a computer and a phone.
// It serves the built website (npm run build) on its own, so it needs no database.
// Run: npm run check:landing   Screenshots: checks/screenshots/<desktop|phone>/
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { chromium } from "playwright";

const DIST = join(process.cwd(), "client", "dist");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff": "font/woff", ".woff2": "font/woff2" };

// Static files, and index.html for every other address (the website handles its own routes).
const server = createServer(async (request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
  try {
    const body = await readFile(join(DIST, path));
    response.writeHead(200, { "content-type": TYPES[extname(path)] || "application/octet-stream" }).end(body);
  } catch {
    response.writeHead(200, { "content-type": "text/html" }).end(await readFile(join(DIST, "index.html")));
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = "http://127.0.0.1:" + server.address().port;

let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
  for (const [name, viewport] of Object.entries({ desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } })) {
    const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const dir = "checks/screenshots/" + name;
    await mkdir(dir, { recursive: true });

    await page.goto(url + "/");
    await page.getByRole("heading", { level: 1, name: /See exactly what your AI did/ }).waitFor();
    await page.getByRole("button", { name: "Try the demo" }).waitFor();
    await page.getByRole("tab", { name: "Create account" }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + ": no sideways overflow");
    // On a computer the demo button sits beside the story, in the first screen; on a phone it fits the width.
    const demoBox = await page.getByRole("button", { name: "Try the demo" }).boundingBox();
    if (name === "desktop") assert.ok(demoBox.x > viewport.width / 2 && demoBox.y + demoBox.height <= viewport.height, name + ": demo button in view");
    else assert.ok(demoBox.x >= 0 && demoBox.x + demoBox.width <= viewport.width, name + ": demo button fits a phone");
    await page.screenshot({ path: dir + "/landing.png" });
    await page.screenshot({ path: dir + "/landing-full.png", fullPage: true });

    // A link to one recording (from AgentGuard's guided demo) still shows its note next to the demo button.
    await page.goto(url + "/runs/example-run?externalId=example");
    await page.getByText("You are opening a recording.", { exact: false }).waitFor();
    await page.screenshot({ path: dir + "/landing-opening-recording.png" });

    assert.deepEqual(errors, [], name + ": no browser errors");
    console.log(name + ": landing page passed");
    await context.close();
  }
} finally {
  if (browser) await browser.close();
  server.close();
}
