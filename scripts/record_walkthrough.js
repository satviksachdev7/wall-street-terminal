// Records examples/walkthrough.mp4 and its poster: a phone-sized tour of the running app.
// Starts and stops app.py itself. Needs Node, Playwright (Chromium) and ffmpeg.
//   node scripts/record_walkthrough.js
// The caption bar and the tap dot are drawn by this script. They are not part of the app.
const { chromium } = require("playwright");
const { spawn, execFileSync } = require("child_process");
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");

const ROOT = path.join(__dirname, ".."), PORT = 8765, BASE = `http://localhost:${PORT}`;
const VIDEO = path.join(ROOT, "examples", "walkthrough.mp4"), POSTER = path.join(ROOT, "examples", "walkthrough-poster.png");
const WIDTH = 390, HEIGHT = 844, SCALE = 2, FPS = 30;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function overlay() { // runs in the page on every load
  addEventListener("DOMContentLoaded", () => {
    const cap = document.createElement("div"), dot = document.createElement("div");
    cap.id = "rec-caption";
    cap.textContent = sessionStorage.getItem("rec-caption") || "";
    cap.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:99;padding:12px 16px;background:#ecebe6;color:#111418;font:600 16px/1.35 system-ui,sans-serif;text-align:center;pointer-events:none";
    dot.style.cssText = "position:fixed;z-index:100;width:36px;height:36px;margin:-18px 0 0 -18px;border-radius:50%;background:#e8ab2e99;border:2px solid #fff;pointer-events:none;opacity:0;transition:opacity .35s";
    document.body.append(cap, dot);
    addEventListener("pointerdown", (e) => {
      dot.style.left = `${e.clientX}px`; dot.style.top = `${e.clientY}px`; dot.style.opacity = 1;
      setTimeout(() => { dot.style.opacity = 0; }, 350);
    }, true);
  });
}

async function startApp() {
  const app = spawn("python3", ["app.py", "--host", "127.0.0.1", "--port", String(PORT)], { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] });
  for (let i = 0; i < 50; i++) {
    if (app.exitCode != null) throw new Error("app.py exited early");
    try { if ((await fetch(`${BASE}/api/meta`)).ok) return app; } catch { /* not up yet */ }
    await sleep(200);
  }
  app.kill();
  throw new Error("app.py did not start");
}

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "walkthrough-"));
  const app = await startApp();
  let browser;
  try {
    // The flag makes screencast frames come out at 2x, as sharp as a phone screen.
    browser = await chromium.launch({ args: [`--force-device-scale-factor=${SCALE}`] });
    const ctx = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: SCALE, isMobile: true, hasTouch: true });
    await ctx.addInitScript(overlay);
    const page = await ctx.newPage(), problems = [];
    page.on("pageerror", (e) => problems.push(e.message));
    page.on("console", (m) => m.type() === "error" && problems.push(m.text()));

    const say = async (text, ms = 0) => {
      await page.evaluate((t) => { sessionStorage.setItem("rec-caption", t); document.querySelector("#rec-caption").textContent = t; }, text);
      await sleep(ms);
    };
    const ready = async (title) => {
      await page.waitForFunction((t) => document.title.startsWith(t), title);
      await page.waitForSelector("main:not(.loading) h1");
    };
    const tap = async (sel) => { await sleep(350); await page.locator(sel).first().tap(); };
    // Glide so that an element's top sits just below the top of the screen.
    const scroll = async (sel, ms = 1300) => {
      await page.evaluate(([sel, ms]) => new Promise((done) => {
        const from = scrollY, el = sel && document.querySelector(sel);
        const max = document.documentElement.scrollHeight - innerHeight;
        const to = el ? Math.min(max, Math.max(0, from + el.getBoundingClientRect().top - 12)) : 0, t0 = performance.now();
        (function step(now) {
          const t = Math.min(1, Math.max(0, now - t0) / ms), k = t < .5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2;
          scrollTo(0, from + (to - from) * k);
          t < 1 ? requestAnimationFrame(step) : done();
        })(t0);
      }), [sel, ms]);
    };
    const type = async (sel, text) => { await tap(sel); await page.locator(sel).pressSequentially(text, { delay: 170 }); await sleep(500); };

    await page.goto(`${BASE}/`);
    await ready("Market overview");
    await say("Market overview: four index ETFs");

    // Frames arrive only when the screen changes, so keep each one's timestamp.
    const frames = [], cdp = await ctx.newCDPSession(page);
    cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
      const file = path.join(dir, `${String(frames.length).padStart(5, "0")}.jpg`);
      fs.writeFileSync(file, Buffer.from(data, "base64"));
      frames.push({ file, t: metadata.timestamp });
      cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    });
    await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: WIDTH * SCALE, maxHeight: HEIGHT * SCALE });
    const began = Date.now(), chapters = [];
    const chapter = (name) => { chapters.push([((Date.now() - began) / 1000).toFixed(1), name]); };

    chapter("Overview");
    await sleep(3500);
    await scroll("main > .card");
    await say(`Risk gauge: ${await page.textContent(".score .value")}, ${await page.textContent(".score .label")}`, 5500);
    await scroll(null, 1000);

    chapter("Breadth");
    await tap('nav a[href="#/breadth"]');
    await ready("Breadth");
    await say("Breadth: share of stocks above their averages", 3800);
    await scroll("#chart");
    await sleep(3200);
    await scroll(null, 1000);

    chapter("Screener");
    await tap('nav a[href="#/screener"]');
    await ready("Screener");
    await say("Screener: pick one rule", 2200);
    await say("Rule: 1-month change above 5%");
    await tap("[name=field]"); // native dropdown lists are not drawn in a headless browser
    await page.selectOption("[name=field]", "chg_21d");
    await sleep(1000);
    await page.fill("[name=value]", "");
    await type("[name=value]", "5");
    await tap("#rule button");
    await page.waitForFunction(() => location.hash.includes("chg_21d") && /1-month/.test(document.querySelector("main .card p")?.textContent));
    await say(await page.textContent("main .card h2"));
    await scroll("main > div.card", 1000);
    await sleep(3800);
    await scroll(null, 900);

    chapter("Stock page");
    await say("Go to a stock: NVDA");
    await type("#jump-input", "NVDA");
    await page.press("#jump-input", "Enter");
    await ready("NVDA");
    await say("Stock page: price, averages and volume", 2500);
    const box = await page.locator(".chart").boundingBox();
    await page.touchscreen.tap(box.x + box.width * .6, box.y + 90);
    assert(await page.locator(".tip").isVisible());
    await say("Tap the chart to read any day", 3200);
    await tap('[data-range="3M"]');
    await sleep(2000);
    await scroll("main .grid.two");
    await say("Distance to averages and 52-week levels", 3800);
    await scroll(null, 1000);

    chapter("Watchlist");
    await tap('nav a[href="#/watchlist"]');
    await ready("Watchlist");
    await say("Watchlist: starts empty", 2200);
    for (const t of ["NVDA", "JPM"]) {
      await say(`Add ${t}`);
      await type("#add input", t);
      await tap("#add button");
      await page.waitForSelector(`[data-remove="${t}"]`);
      await sleep(1400);
    }
    await say("Now reload the page", 1800);
    chapter("Reload");
    await page.reload();
    await ready("Watchlist");
    await page.waitForSelector("[data-remove]");
    const kept = await page.evaluate(() => localStorage.getItem("wst.watchlist.v1"));
    assert.equal(kept, '["NVDA","JPM"]');
    assert.equal(await page.locator("[data-remove]").count(), 2);
    await say("After the reload: both tickers are still saved", 4000);

    const ended = Date.now() / 1000;
    await cdp.send("Page.stopScreencast");
    assert.deepEqual(problems, []);

    const list = ["ffconcat version 1.0"];
    frames.forEach((f, i) => list.push(`file '${f.file}'`, `duration ${Math.max(.001, (frames[i + 1]?.t ?? ended) - f.t).toFixed(4)}`));
    list.push(`file '${frames.at(-1).file}'`); // the concat format ignores the last duration without this
    fs.writeFileSync(path.join(dir, "list.txt"), list.join("\n"));
    const ff = (...a) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...a], { stdio: "inherit" });
    ff("-f", "concat", "-safe", "0", "-i", path.join(dir, "list.txt"), "-vf", `fps=${FPS},scale=${WIDTH * SCALE}:${HEIGHT * SCALE}:out_range=tv,format=yuv420p`,
      "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-movflags", "+faststart", VIDEO);
    ff("-ss", "2", "-i", VIDEO, "-frames:v", "1", POSTER); // overview with the gauge and the sample-data label
    console.log(`${frames.length} screen updates; watchlist after reload: ${kept}; no script errors`);
    chapters.forEach(([t, name]) => console.log(`  ${t.padStart(5)}s  ${name}`));
    console.log(`${path.relative(ROOT, VIDEO)}: ${(fs.statSync(VIDEO).size / 1e6).toFixed(2)} MB`);
  } finally {
    if (browser) await browser.close();
    app.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
