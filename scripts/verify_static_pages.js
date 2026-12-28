// Opens static-export/ in a phone-sized browser, once from disk (file://) and once from a plain
// static host in a sub-folder, and compares every rendered page with the Python app. Needs Playwright.
//   node scripts/verify_static_pages.js
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const { pathToFileURL } = require("url");
const assert = require("assert"), path = require("path");
const ROOT = path.join(__dirname, ".."), EXPORT = path.join(ROOT, "static-export");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PAGES = ["#/", "#/breadth", "#/screener", "#/screener?field=chg_21d&op=above&value=5", "#/screener?field=volume&op=below&value=5",
  "#/screener?field=bad&op=above&value=1", "#/stock/NVDA", "#/stock/SPY", "#/stock/ZZZ", "#/watchlist", "#/nowhere"];

async function tour(browser, base) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage(), problems = [], html = {};
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("request", (r) => { if (!r.url().startsWith(new URL(".", base).href) && !r.url().startsWith("data:")) problems.push(`outside request: ${r.url()}`); });
  const settled = () => page.waitForFunction(() => document.querySelector("main").innerHTML && !document.querySelector("main.loading") && document.title.includes("|"));
  for (const hash of PAGES) {
    await page.goto("about:blank");
    await page.goto(base + hash);
    await settled();
    html[hash] = await page.evaluate(() => ["#macro", "#source", "#quality", "#tickers", "main"].map((s) => document.querySelector(s).outerHTML).join("\n"));
    assert((await page.textContent("#source")).startsWith("Synthetic sample data"), `${hash}: no sample-data label`);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${hash}: scrolls sideways`);
  }
  // Watchlist: add from a stock page and by typing, remove one, then reopen in a new tab.
  await page.goto(base + "#/stock/NVDA"); await settled();
  await page.tap("#watch");
  await page.tap('nav a[href="#/watchlist"]');
  for (const t of ["JPM", "KO"]) { await page.fill("#add input", t); await page.tap("#add button"); await page.waitForSelector(`[data-remove="${t}"]`); }
  await page.tap('[data-remove="KO"]');
  await page.waitForSelector('[data-remove="KO"]', { state: "detached" });
  await page.close();
  const again = await ctx.newPage();
  await again.goto(base + "#/watchlist");
  await again.waitForSelector("[data-remove]");
  html["watchlist after reopening"] = await again.evaluate(() => document.querySelector("main").outerHTML);
  assert.equal(await again.evaluate(() => localStorage.getItem("wst.watchlist.v1")), '["NVDA","JPM"]');
  assert.deepEqual(problems, []);
  await ctx.close();
  return html;
}

(async () => {
  const servers = [spawn("python3", ["app.py", "--host", "127.0.0.1", "--port", "8767"], { cwd: ROOT, stdio: "ignore" }),
    spawn("python3", ["-m", "http.server", "8768", "--bind", "127.0.0.1"], { cwd: ROOT, stdio: "ignore" })];
  const browser = await chromium.launch();
  try {
    for (const port of [8767, 8768]) for (let i = 0; ; i++) { try { await fetch(`http://127.0.0.1:${port}/`); break; } catch (e) { if (i > 50) throw e; await sleep(200); } }
    const [app, file, host] = await Promise.all(["http://127.0.0.1:8767/", pathToFileURL(path.join(EXPORT, "index.html")).href, "http://127.0.0.1:8768/static-export/"].map((b) => tour(browser, b)));
    for (const [name, got] of [["opened as a file", file], ["static host, sub-folder", host]]) {
      for (const k of Object.keys(app)) assert(got[k] === app[k], `${name}: ${k} renders differently`);
      console.log(`${name}: ${Object.keys(app).length} pages render the same HTML as app.py; label shown; watchlist saved; no outside requests`);
    }
    console.log("PASS");
  } finally { await browser.close(); servers.forEach((s) => s.kill()); }
})().catch((e) => { console.error(`FAIL: ${e.message}`); process.exit(1); });
