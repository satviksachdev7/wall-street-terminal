// Drives the running app in a phone-sized browser, checks each flow, and saves examples/.
// Dev tool only (needs Playwright): node scripts/capture_examples.js [base URL]
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path"), assert = require("assert");
const BASE = process.argv[2] || "http://localhost:8000";
const OUT = path.join(__dirname, "..", "examples");

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const problems = [];
  page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));
  page.on("request", (r) => { if (!r.url().startsWith(BASE) && !r.url().startsWith("data:")) problems.push(`outside request: ${r.url()}`); });
  const api = async (p) => (await ctx.request.get(`${BASE}/api/${p}`)).json();
  const title = (t) => page.waitForFunction((t) => document.title.startsWith(t), t);
  const step = (msg) => console.log(`ok  ${msg}`);
  const visit = async (hash, t) => { await page.goto(`${BASE}/${hash}`); await title(t); await page.waitForSelector("main:not(.loading)"); };

  async function save(name, json, el) {
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert(wide <= 0, `${name}: page scrolls sideways by ${wide}px`);
    // Buttons and macro readings must be on screen without scrolling sideways.
    const off = await page.evaluate(() => [...document.querySelectorAll("button, .macro, th")].filter((e) => !e.closest("details") && e.getBoundingClientRect().right > innerWidth).map((e) => e.textContent));
    assert.deepEqual(off, [], `${name}: off screen: ${off}`);
    if (json) fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify(json, null, 1) + "\n");
    await (el ? page.locator(el) : page).screenshot({ path: path.join(OUT, `${name}.png`), ...(el ? {} : { fullPage: true }) });
    // Self-contained copy of the rendered page: styles inlined, script and long table removed.
    const html = await page.evaluate(async () => {
      const css = await (await fetch("style.css")).text(), doc = document.documentElement.cloneNode(true);
      doc.querySelectorAll("script, noscript, details, datalist, link[rel=stylesheet]").forEach((n) => n.remove());
      doc.querySelector("head").insertAdjacentHTML("beforeend", `<style>${css}</style>`);
      return `<!DOCTYPE html>\n${doc.outerHTML}\n`;
    });
    if (!el) fs.writeFileSync(path.join(OUT, `${name}.html`), html);
    step(`saved ${name}`);
  }

  fs.mkdirSync(OUT, { recursive: true });
  await visit("#/", "Market overview");
  const o = await api("overview");
  assert.equal(await page.textContent(".score .value"), String(o.gauge.score));
  assert.equal(await page.locator("main a.tile").count(), 4);
  await save("overview", o);

  const macro = await api("macro");
  assert.equal(await page.locator(".macro").count(), 4);
  await save("macro", macro, "#macro");

  await visit("#/breadth", "Breadth");
  await save("breadth", await api("breadth"));

  await visit("#/screener", "Screener");
  await page.selectOption("[name=field]", "chg_21d");
  await page.selectOption("[name=op]", "above");
  await page.fill("[name=value]", "5");
  await page.click("text=Run screen");
  await page.waitForFunction(() => location.hash.includes("chg_21d") && !document.querySelector("main.loading"));
  await page.waitForFunction(() => document.querySelector(".card h2 + p")?.textContent.includes("1-month"));
  const s = await api("screener?field=chg_21d&op=above&value=5");
  assert.equal(await page.locator("main tbody tr").count(), s.count);
  await save("screener", s);

  await page.locator("main tbody a.sym").first().tap();
  const top = s.results[0].symbol;
  await title(top);
  step(`screener result opens ${top}`);

  await page.fill("#jump-input", "nvda");
  await page.press("#jump-input", "Enter");
  await title("NVDA");
  const box = await page.locator(".chart").boundingBox();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + 100);
  assert(await page.locator(".tip").isVisible());
  step(`chart tap reads: ${(await page.innerText(".tip")).replace(/\n/g, " | ")}`);
  for (const r of ["3M", "6M", "2Y", "1Y"]) {
    await page.click(`[data-range="${r}"]`);
    assert.equal(await page.locator(".chart rect").count(), { "3M": 63, "6M": 126, "1Y": 252, "2Y": 504 }[r]);
  }
  await page.click("#watch");
  assert.equal(await page.textContent("#watch"), "Remove from watchlist");
  await save("stock-NVDA", await api("stock/NVDA"));

  await visit("#/watchlist", "Watchlist");
  for (const t of ["jpm", "SPY", "KO"]) {
    await page.fill("#add input", t);
    await page.click("text=Add ticker");
    await page.waitForSelector(`[data-remove="${t.toUpperCase()}"]`);
  }
  await page.fill("#add input", "ZZZ");
  await page.click("text=Add ticker");
  const rejected = await page.textContent("#add-msg");
  assert(rejected.includes("not one of"));
  await page.click('[data-remove="KO"]');
  await page.waitForSelector('[data-remove="KO"]', { state: "detached" });
  await page.reload();
  await page.waitForSelector("[data-remove]");
  const stored = await page.evaluate(() => localStorage.getItem("wst.watchlist.v1"));
  assert.equal(stored, '["NVDA","JPM","SPY"]');
  assert.equal(await page.locator("[data-remove]").count(), 3);
  step(`watchlist after reload: ${stored}; ZZZ rejected: "${rejected}"`);
  await save("watchlist", { localStorage: { "wst.watchlist.v1": JSON.parse(stored) }, quotes: await api("quotes?symbols=NVDA,JPM,SPY") });

  assert.deepEqual(problems, []);
  await visit("#/stock/%3Cimg%20src=x%3E", "Error"); // 404 is expected here, so checked last
  assert.equal(await page.locator("main img").count(), 0);
  step(`unknown ticker shows: ${await page.textContent("main p")}`);
  await browser.close();
  console.log("all flows passed, no script errors, no outside requests");
})().catch((e) => { console.error(e); process.exit(1); });
