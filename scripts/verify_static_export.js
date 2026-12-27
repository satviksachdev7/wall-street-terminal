// Correctness gate: runs app.py and compares its API with static-export/analytics.js.
// Every field of every response must be identical, with no tolerance. Needs only Node and Python.
//   node scripts/verify_static_export.js
const { spawn, execFileSync } = require("child_process");
const assert = require("assert"), fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, ".."), PORT = 8766, BASE = `http://127.0.0.1:${PORT}/`;

for (const f of ["data.js", "analytics.js"]) vm.runInThisContext(fs.readFileSync(path.join(ROOT, "static-export", f), "utf8"), f);
const local = (p) => { try { return { ok: true, body: WST.request(p) }; } catch (e) { return { ok: false, body: { error: e.message } }; } };
const leaves = (x) => x !== null && typeof x === "object" ? Object.values(x).reduce((n, v) => n + leaves(v), 0) : 1;

async function main() {
  // The rounding port on its own, against Python's round(): random values and exact ties.
  const xs = [];
  for (let i = 0; i < 20000; i++) xs.push((Math.random() - .5) * 10 ** (i % 8), (i - 10000) / 8, (i - 10000) / 2);
  const py = JSON.parse(execFileSync("python3", ["-c", "import json,sys;print(json.dumps([[round(x,d) for d in (0,1,2)] for x in json.load(sys.stdin)]))"], { input: JSON.stringify(xs), maxBuffer: 1e8 }));
  // + 0 because Python's round(x, 0-digit int) has no negative zero after JSON
  xs.forEach((x, i) => [0, 1, 2].forEach((d) => assert.equal(WST.round(x, d) + 0, py[i][d] + 0, `round(${x}, ${d})`)));
  console.log(`rounding            ${xs.length * 3} values identical to Python`);

  const app = spawn("python3", ["app.py", "--host", "127.0.0.1", "--port", String(PORT)], { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] });
  try {
    let meta;
    for (let i = 0; i < 50 && !meta; i++) {
      if (app.exitCode != null) throw new Error("app.py exited early");
      try { meta = await (await fetch(`${BASE}api/meta`)).json(); } catch { await new Promise((r) => setTimeout(r, 200)); }
    }
    const rules = [];
    for (const { id } of meta.fields) for (const op of ["above", "below"]) for (const v of ["0", "1", "-2.5", "5", "20", "1e1"]) rules.push(`api/screener?field=${id}&op=${op}&value=${v}`);
    const groups = {
      meta: ["api/meta"], overview: ["api/overview"], breadth: ["api/breadth"], macro: ["api/macro"],
      "stock pages": meta.instruments.map((i) => `api/stock/${i.symbol}`),
      screener: rules,
      watchlist: ["api/quotes?symbols=NVDA,JPM,SPY", "api/quotes?symbols=nvda,%20zzz,NVDA", `api/quotes?symbols=${meta.instruments.map((i) => i.symbol)}`],
      errors: ["api/nope", "api/stock/ZZZ", "api/stock/%3Cimg%20src=x%3E", "api/screener", "api/quotes?symbols=", `api/quotes?symbols=${"A,".repeat(101)}`,
        "api/screener?field=price&op=above&value=1", "api/screener?field=volume&op=x&value=1", "api/screener?field=volume&op=above&value=abc",
        "api/screener?field=volume&op=above&value=nan", "api/screener?field=volume&op=above&value=-inf", "api/screener?field=volume&op=above&value="],
    };
    let failed = 0, total = 0;
    const seen = {};
    for (const [name, paths] of Object.entries(groups)) {
      let values = 0, bad = 0;
      for (const p of paths) {
        const res = await fetch(BASE + p), body = await res.json(), mine = local(p);
        seen[p] = [body, mine.body];
        try { assert.deepStrictEqual(mine, { ok: res.ok, body }); values += leaves(body); } catch (e) { bad++; console.error(`MISMATCH ${p}\n${e.message}`); }
      }
      failed += bad; total += values;
      console.log(`${name.padEnd(19)} ${bad ? `${bad} of ${paths.length} DIFFER` : `${paths.length} response${paths.length > 1 ? "s" : ""}, ${values} values identical`}`);
    }
    const show = (label, p, f) => console.log(`${label.padEnd(36)} ${String(f(seen[p][0])).padEnd(30)} ${f(seen[p][1])}`);
    console.log(`\n${"".padEnd(36)} ${"app.py".padEnd(30)} static export`);
    show("Risk gauge", "api/overview", (o) => `${o.gauge.score} ${o.gauge.label} (${o.gauge.score_exact})`);
    show("Component scores", "api/overview", (o) => o.gauge.components.map((c) => c.score).join(" "));
    show("Above 20 / 50 / 200-day", "api/breadth", (b) => b.above.map((a) => a.count).join(" / ") + ` of ${b.universe_size}`);
    show("Up / down, new highs / lows", "api/breadth", (b) => `${b.advancers} / ${b.decliners}, ${b.new_highs_52w} / ${b.new_lows_52w}`);
    show("Screener: 1-month change above 5%", "api/screener?field=chg_21d&op=above&value=5", (s) => s.results.map((q) => q.symbol).join(" "));
    const nvda = "api/stock/NVDA";
    show("NVDA price, 1-day", nvda, (d) => `${d.quote.price}, ${d.quote.chg_1d}%`);
    show("NVDA vs 20 / 50 / 200-day", nvda, (d) => d.levels.slice(0, 3).map((l) => `${l.distance_pct}%`).join(" / "));
    show("NVDA 52-week high / low", nvda, (d) => d.levels.slice(3).map((l) => l.level).join(" / "));
    show("NVDA volatility", nvda, (d) => `${d.stats.volatility_21d}%`);
    show("Fed funds, 2Y, 10Y, CPI", "api/macro", (m) => m.series.map((s) => s.value).join(" "));
    if (failed) throw new Error(`${failed} responses differ`);
    console.log(`\nPASS: ${Object.values(groups).flat().length} responses, ${total} values, all identical`);
  } finally { app.kill(); }
}
main().catch((e) => { console.error(`FAIL: ${e.message}`); process.exit(1); });
