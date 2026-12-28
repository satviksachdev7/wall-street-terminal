"use strict";
const $ = (sel, root = document) => root.querySelector(sel);
const main = $("#main");
let meta;

/* ---------- formatting: every value that reaches innerHTML goes through esc() or a number formatter ---------- */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (x, d = 2) => x == null ? "n/a" : x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const signed = (x, d = 2, unit = "") => x == null ? "n/a" : `${x > 0 ? "+" : x < 0 ? "−" : ""}${num(Math.abs(x), d)}${unit}`;
const delta = (x, unit = "%") => x == null ? "n/a"
  : `<span class="${x > 0 ? "up" : x < 0 ? "down" : "muted"}">${signed(x, 2, unit)}</span>`;
const millions = (x) => x == null ? "n/a" : `${num(x / 1e6, 1)}M`;
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const day = (iso) => { const [y, m, d] = iso.split("-"); return `${MONTHS[m - 1]} ${+d}, ${y}`; };
const stockLink = (s) => `<a class="sym" href="#/stock/${encodeURIComponent(s)}">${esc(s)}</a>`;

async function get(path) {
  let res;
  try { res = await fetch(path); } catch { throw new Error("Cannot reach the server. Check that app.py is still running."); }
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

/* ---------- watchlist: localStorage only, nothing is sent to be stored on the server ---------- */
const watch = {
  key: "wst.watchlist.v1",
  memory: null, // fallback when the browser blocks storage (e.g. some private modes)
  list() {
    if (this.memory) return this.memory;
    try {
      const v = JSON.parse(localStorage.getItem(this.key) || "[]");
      return Array.isArray(v) ? v.filter((s) => typeof s === "string") : [];
    } catch { return []; }
  },
  save(v) { try { localStorage.setItem(this.key, JSON.stringify(v)); } catch { this.memory = v; } },
  has(s) { return this.list().includes(s); },
  add(s) { if (!this.has(s)) this.save([...this.list(), s]); },
  remove(s) { this.save(this.list().filter((x) => x !== s)); },
};

/* ---------- charts ---------- */
function spark(values) {
  const lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1) * 200).toFixed(1)},${(31 - (v - lo) / span * 28).toFixed(1)}`);
  return `<svg viewBox="0 0 200 34" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts.join(" ")}" fill="none" stroke="var(--s1)" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
}

function ticks(lo, hi, n) {
  const raw = (hi - lo) / n, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(v);
  return { out, digits: Math.max(0, step % 1 === 0 ? 0 : step * 10 % 1 === 0 ? 1 : 2) };
}

/* Line chart on one axis, with an optional separate volume panel underneath.
   opts: dates, series [{name, color, values}], unit, digits, volume?, range? [lo, hi], label */
function lineChart(host, opts) {
  const { dates, series, volume, unit = "", digits = 2 } = opts;
  let at = null;
  host.innerHTML = `<div class="legend">${series.map((s) => `<span><i class="key" style="background:${s.color}"></i>${esc(s.name)}</span>`).join("")}</div>
    <div class="chart" tabindex="0" role="img" aria-label="${esc(opts.label)}. Use left and right arrow keys to read values."><svg></svg><div class="tip" hidden></div></div>`;
  const box = $(".chart", host), svg = $("svg", host), tip = $(".tip", host);
  let geo;

  function draw() {
    const W = box.clientWidth, H = 260, volH = volume ? 74 : 0;
    if (!W) return;
    const all = series.flatMap((s) => s.values).filter((v) => v != null);
    let [lo, hi] = opts.range || [Math.min(...all), Math.max(...all)];
    if (!opts.range) { const pad = (hi - lo || 1) * .05; lo -= pad; hi += pad; }
    const t = ticks(lo, hi, 5), fmt = (v) => num(v, t.digits) + unit;
    const left = 8, right = W - Math.max(...t.out.map((v) => fmt(v).length)) * 7 - 12, top = 8, n = dates.length;
    const x = (i) => left + i / (n - 1) * (right - left), y = (v) => top + (hi - v) / (hi - lo) * (H - top);
    let s = t.out.map((v) => `<line class="gridline" x1="${left}" x2="${right}" y1="${y(v)}" y2="${y(v)}"/><text x="${right + 8}" y="${y(v) + 4}">${fmt(v)}</text>`).join("");

    // month labels, thinned to the available width
    const starts = dates.map((d, i) => i && d.slice(0, 7) !== dates[i - 1].slice(0, 7) ? i : 0).filter(Boolean);
    const every = Math.ceil(starts.length / Math.max(2, Math.floor((right - left) / 62)));
    const axisY = H + volH + 18;
    starts.forEach((i, k) => {
      if (k % every || x(i) > right - 34) return;
      const [yr, m] = dates[i].split("-");
      s += `<text x="${x(i)}" y="${axisY}">${MONTHS[m - 1]} ’${yr.slice(2)}</text>`;
    });
    if (volume) {
      const max = Math.max(...volume), base = H + volH, w = Math.max(1, (right - left) / n - (n < 130 ? 2 : .5));
      s += `<text x="${right + 8}" y="${H + 26}">Vol</text><text x="${right + 8}" y="${H + 41}">${num(max / 1e6, max < 1e7 ? 1 : 0)}M</text><line class="gridline" x1="${left}" x2="${right}" y1="${base}" y2="${base}"/>`;
      s += volume.map((v, i) => { const h = v / max * (volH - 16); return `<rect x="${(x(i) - w / 2).toFixed(1)}" y="${(base - h).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="#6d747f"/>`; }).join("");
    }
    for (const l of [...series].reverse()) {
      let d = "", pen = false;
      l.values.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`; pen = true; });
      s += `<path d="${d}" fill="none" stroke="${l.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    }
    svg.setAttribute("height", axisY + 6);
    svg.innerHTML = s + `<g class="hover"></g>`;
    geo = { x, y, left, right, n, W, bottom: H + volH };
    if (at != null) show(at);
  }
  function show(i) {
    at = Math.max(0, Math.min(geo.n - 1, i));
    const X = geo.x(at);
    $(".hover", svg).innerHTML = `<line class="cross" x1="${X}" x2="${X}" y1="0" y2="${geo.bottom}"/>` + series.filter((s) => s.values[at] != null)
      .map((s) => `<circle cx="${X}" cy="${geo.y(s.values[at])}" r="4" fill="${s.color}" stroke="var(--surface)" stroke-width="2"/>`).join("");
    tip.innerHTML = `<div class="muted">${day(dates[at])}</div>` + series.map((s) => `<div><i class="key" style="background:${s.color}"></i><b>${s.values[at] == null ? "n/a" : num(s.values[at], digits) + unit}</b> <span class="muted">${esc(s.name)}</span></div>`).join("")
      + (volume ? `<div><b>${millions(volume[at])}</b> <span class="muted">Volume</span></div>` : "");
    tip.hidden = false;
    const w = tip.offsetWidth;
    tip.style.left = `${X > geo.W / 2 ? Math.max(0, X - w - 12) : Math.min(geo.W - w, X + 12)}px`;
  }
  const hide = () => { at = null; tip.hidden = true; const g = $(".hover", svg); if (g) g.innerHTML = ""; };
  const point = (e) => show(Math.round((e.clientX - box.getBoundingClientRect().left - geo.left) / (geo.right - geo.left) * (geo.n - 1)));
  box.addEventListener("pointermove", point);
  box.addEventListener("pointerdown", point);
  box.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") hide(); });
  box.addEventListener("blur", hide);
  box.addEventListener("keydown", (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (step) { e.preventDefault(); show(at == null ? geo.n - 1 : at + step); }
  });
  new ResizeObserver(draw).observe(box);
  draw();
}

/* ---------- pages: each returns {title, html, ready?} ---------- */
async function overview() {
  const o = await get("api/overview"), g = o.gauge, b = o.breadth;
  return { title: "Market overview", html: `
    <div class="head"><h1>Market overview</h1><span class="muted small">Close, ${day(o.as_of)}</span></div>
    <div class="grid four">${o.indexes.map((q) => `<a class="card tile" href="#/stock/${q.symbol}">
      <div><b>${esc(q.symbol)}</b></div><div class="value">${num(q.price)}</div>
      <div>${delta(q.change, "")} (${delta(q.chg_1d)})</div>${spark(q.spark)}<div class="muted small">3 months</div></a>`).join("")}</div>
    <div class="card"><h2>Risk gauge</h2>
      <div class="score"><span class="value">${g.score}</span><span class="label">${esc(g.label)}</span></div>
      <div class="meter" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${g.score}" aria-label="Risk gauge"><i style="width:${g.score}%"></i></div>
      <div class="ends"><span>0 risk-off</span><span>100 risk-on</span></div>
      <div class="scroll" style="margin-top:12px"><table><thead><tr><th>Component</th><th>Reading</th><th>Score</th><th class="wide" aria-hidden="true"></th><th>Weight</th><th>Points</th></tr></thead><tbody>
      ${g.components.map((c) => `<tr><td class="wrap">${esc(c.name)}<div class="muted small">${esc(c.group)}</div></td>
        <td>${c.unit === "%" ? (c.name.startsWith("SPY") ? signed(c.value, 2, "%") : (c.value == null ? "n/a" : num(c.value, 1) + "%")) : c.value == null ? "n/a" : `${c.value} ${esc(c.unit)}`}</td>
        <td>${num(c.score, 1)}</td><td class="wide" aria-hidden="true"><div class="bar"><i style="width:${c.score ?? 0}%"></i></div></td><td>${c.weight}%</td><td>${num(c.points, 1)}</td></tr>`).join("")}
      </tbody></table></div>
      <p class="muted small">Score is where the reading falls on its fixed scale; points are score × weight. Points add up to ${num(g.score_exact, 1)}, before rounding.</p></div>
    <div class="card"><h2>Breadth</h2><div>${b.above.map((a) => `<b>${num(a.pct, 1)}%</b> <span class="muted">above ${a.average}-day</span>`).join(" &nbsp; ")}</div>
      <p style="margin:6px 0 0"><b>${b.advancers}</b> <span class="muted">up,</span> <b>${b.decliners}</b> <span class="muted">down, of ${b.universe_size} stocks.</span> <a href="#/breadth">Breadth detail</a></p></div>` };
}

async function breadth() {
  const b = await get("api/breadth"), h = b.history;
  return { title: "Breadth", html: `
    <div class="head"><h1>Breadth</h1><span class="muted small">${b.universe_size} bundled stocks, index ETFs excluded. Close, ${day(b.as_of)}</span></div>
    <div class="grid four">${b.above.map((a) => `<div class="card tile"><div class="muted">Above ${a.average}-day average</div><div class="value">${num(a.pct, 1)}%</div><div class="muted small">${a.count} of ${a.of} stocks</div></div>`).join("")}
      <div class="card tile"><div class="muted">Up / down on the day</div><div class="value">${b.advancers} / ${b.decliners}</div><div class="muted small">${b.unchanged} unchanged</div></div></div>
    <div class="card"><h2>Share of stocks above their average, past year</h2><div id="chart"></div>
      <details><summary>Table of values</summary><div class="scroll"><table><thead><tr><th>Date</th><th>Above 50-day</th><th>Above 200-day</th></tr></thead><tbody>${[...h].reverse().map((r) => `<tr><td>${day(r[0])}</td><td>${num(r[1], 1)}%</td><td>${r[2] == null ? "n/a" : num(r[2], 1) + "%"}</td></tr>`).join("")}</tbody></table></div></details></div>
    <div class="grid two"><div class="card"><h2>Above 50-day average, by sector</h2><table><tbody>${b.sectors.map((s) => `<tr><td class="wrap">${esc(s.sector)}</td><td>${s.above50} of ${s.stocks}</td><td style="width:35%"><div class="bar"><i style="width:${s.pct50}%"></i></div></td></tr>`).join("")}</tbody></table></div>
    <div class="card"><h2>52-week closing extremes</h2><table><tbody><tr><td>Stocks at a new high</td><td>${b.new_highs_52w}</td></tr><tr><td>Stocks at a new low</td><td>${b.new_lows_52w}</td></tr></tbody></table></div></div>`,
  ready() {
    lineChart($("#chart"), { dates: h.map((r) => r[0]), unit: "%", digits: 1, range: [0, 100], label: "Percent of stocks above their 50-day and 200-day averages",
      series: [{ name: "Above 50-day", color: "var(--s1)", values: h.map((r) => r[1]) }, { name: "Above 200-day", color: "var(--s2)", values: h.map((r) => r[2]) }] });
  } };
}

const quoteRow = (q, extra = "", first = "") => `<tr><td class="wrap">${stockLink(q.symbol)}<div class="muted small">${esc(q.name)}</div></td>${first}<td>${num(q.price)}</td><td>${delta(q.chg_1d)}</td>${extra}`;

async function screener(params) {
  const p = new URLSearchParams(params);
  const field = p.get("field") || "dist_sma50", op = p.get("op") || "above", value = p.get("value") || "0";
  let r, error;
  try { r = await get(`api/screener?${new URLSearchParams({ field, op, value })}`); } catch (e) { error = e; }
  const f = meta.fields.find((x) => x.id === field);
  const cell = (q) => field === "volume" ? millions(q.volume) : field === "rel_volume" ? num(q.rel_volume) + "x" : delta(q[field]);
  // 1-day change and volume always have a column of their own
  const own = field !== "chg_1d" && field !== "volume";
  return { title: "Screener", html: `
    <div class="head"><h1>Screener</h1></div>
    <form class="card rule" id="rule">
      <label>Measure<select name="field">${meta.fields.map((x) => `<option value="${x.id}"${x.id === field ? " selected" : ""}>${esc(x.label)}</option>`).join("")}</select></label>
      <label>Is<select name="op">${["above", "below"].map((x) => `<option${x === op ? " selected" : ""}>${x}</option>`).join("")}</select></label>
      <label><span>Value (<span id="unit">${esc(f ? f.unit : "")}</span>)</span><input name="value" type="number" step="any" required value="${esc(value)}"></label>
      <button class="primary">Run screen</button></form>
    ${error ? `<div class="card error">${esc(error.message)}</div>` : `<div class="card"><h2>${r.count} of ${r.universe_size} stocks match</h2>
      <p class="muted small" style="margin:-6px 0 8px">${esc(r.rule.label)} ${r.rule.op} ${esc(r.rule.value)}${r.rule.unit.length > 1 ? " " : ""}${esc(r.rule.unit)}. Close, ${day(r.as_of)}</p>
      ${r.count ? `<div class="scroll"><table><thead><tr><th>Stock</th>${own ? `<th class="wrap">${esc(r.rule.label)}</th>` : ""}<th>Price</th><th>1-day</th><th${own ? ` class="wide"` : ""}>Volume</th></tr></thead><tbody>
      ${r.results.map((q) => quoteRow(q, `<td${own ? ` class="wide"` : ""}>${millions(q.volume)}</td></tr>`, own ? `<td>${cell(q)}</td>` : "")).join("")}</tbody></table></div>` : `<p>No stock meets this rule. Try a value closer to zero, or switch above and below.</p>`}</div>`}`,
  ready() {
    const form = $("#rule");
    form.field.addEventListener("change", () => {
      $("#unit").textContent = meta.fields.find((x) => x.id === form.field.value).unit;
      form.value.value = { volume: 20, rel_volume: 1 }[form.field.value] ?? 0;
    });
    form.addEventListener("submit", (e) => { e.preventDefault(); location.hash = `#/screener?${new URLSearchParams(new FormData(form))}`; });
  } };
}

const RANGES = { "3M": 63, "6M": 126, "1Y": 252, "2Y": 504 };
let range = "1Y";
async function stock(symbol) {
  const d = await get(`api/stock/${encodeURIComponent(symbol)}`), q = d.quote, s = d.stats;
  const stat = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
  return { title: q.symbol, html: `
    <div class="head"><div><h1>${esc(q.symbol)} <span class="muted" style="font-weight:400">${esc(q.name)}</span></h1><div class="muted small">${esc(q.sector)}. Close, ${day(q.date)}</div></div><button class="right" id="watch"></button></div>
    <div class="tile" style="margin-bottom:14px"><span class="value">${num(q.price)}</span> &nbsp;${delta(q.change, "")} (${delta(q.chg_1d)})</div>
    <div class="card"><div class="ranges" role="group" aria-label="Chart range">${Object.keys(RANGES).map((r) => `<button data-range="${r}">${r}</button>`).join("")}</div><div id="chart"></div>
      <details><summary>Table of the last 20 sessions</summary><div class="scroll"><table><thead><tr><th>Date</th><th>Open</th><th>High</th><th>Low</th><th>Close</th><th>Volume</th></tr></thead><tbody>${d.bars.slice(-20).reverse().map((b) => `<tr><td>${day(b[0])}</td>${b.slice(1, 5).map((v) => `<td>${num(v)}</td>`).join("")}<td>${millions(b[5])}</td></tr>`).join("")}</tbody></table></div></details></div>
    <div class="grid two"><div class="card"><h2>Distance to levels</h2><table><thead><tr><th>Level</th><th>Price</th><th>Stock is</th></tr></thead><tbody>
      ${d.levels.map((l) => `<tr><td class="wrap">${esc(l.name)}${l.date ? `<div class="muted small">${day(l.date)}</div>` : ""}</td><td>${num(l.level)}</td><td>${l.distance_pct == null ? "n/a" : `<span class="${l.distance_pct >= 0 ? "up" : "down"}">${num(Math.abs(l.distance_pct))}% ${l.distance_pct >= 0 ? "above" : "below"}</span>`}</td></tr>`).join("")}</tbody></table></div>
    <div class="card"><h2>Key stats</h2><dl class="stats">${stat("Open", num(s.open)) + stat("Previous close", num(s.prev_close)) + stat("Day high", num(s.high)) + stat("Day low", num(s.low))
      + stat("Volume", millions(q.volume)) + stat("20-day avg volume", millions(q.avg_volume)) + stat("5-day", delta(q.chg_5d)) + stat("1-month", delta(q.chg_21d)) + stat("3-month", delta(q.chg_63d)) + stat("1-year", delta(q.chg_252d))
      + stat("Volume vs average", num(q.rel_volume) + "x") + stat("Volatility, annualized", num(s.volatility_21d, 1) + "%")}</dl></div></div>`,
  ready() {
    const chart = () => {
      const b = d.bars.slice(-RANGES[range]), col = (i) => b.map((r) => r[i]);
      document.querySelectorAll("[data-range]").forEach((x) => x.setAttribute("aria-pressed", x.dataset.range === range));
      lineChart($("#chart"), { dates: col(0), volume: col(5), label: `${q.symbol} daily closing price, ${range}`,
        series: [{ name: "Close", color: "var(--s1)", values: col(4) }, { name: "50-day average", color: "var(--s2)", values: col(7) }, { name: "200-day average", color: "var(--s3)", values: col(8) }] });
    };
    document.querySelectorAll("[data-range]").forEach((x) => x.addEventListener("click", () => { range = x.dataset.range; chart(); }));
    chart();
    const btn = $("#watch"), label = () => { btn.textContent = watch.has(q.symbol) ? "Remove from watchlist" : "Add to watchlist"; };
    btn.addEventListener("click", () => { watch.has(q.symbol) ? watch.remove(q.symbol) : watch.add(q.symbol); label(); });
    label();
  } };
}

const isWithheld = (s) => meta.quality.withheld.some((x) => x.symbol === s);

async function watchlist() {
  const list = watch.list();
  const r = list.length ? await get(`api/quotes?symbols=${encodeURIComponent(list.join(","))}`) : { quotes: [], unknown: [] };
  return { title: "Watchlist", html: `
    <div class="head"><h1>Watchlist</h1><span class="muted small">Saved in this browser only</span></div>
    <form class="card rule" id="add"><label>Ticker<input name="symbol" list="tickers" required autocomplete="off" autocapitalize="characters" spellcheck="false"></label><button class="primary">Add ticker</button><span id="add-msg" role="status"></span></form>
    <div class="card">${r.quotes.length ? `<div class="scroll"><table><thead><tr><th>Stock</th><th>Price</th><th>1-day</th><th>vs 50-day</th><th></th></tr></thead><tbody>${r.quotes.map((q) => quoteRow(q, `<td>${delta(q.dist_sma50)}</td><td><button data-remove="${esc(q.symbol)}" aria-label="Remove ${esc(q.symbol)}" title="Remove ${esc(q.symbol)}">×</button></td></tr>`)).join("")}</tbody></table></div>`
      : `<p style="margin:0">No tickers yet. Add one above, or from any stock page.</p>`}
      ${r.unknown.map((s) => `<p>${esc(s)} ${isWithheld(s) ? "is withheld by the data check." : "is not in the current data source."} <button data-remove="${esc(s)}">Remove</button></p>`).join("")}</div>`,
  ready() {
    document.querySelectorAll("[data-remove]").forEach((b) => b.addEventListener("click", () => { watch.remove(b.dataset.remove); render(); }));
    $("#add").addEventListener("submit", async (e) => {
      e.preventDefault();
      const input = e.target.symbol, s = input.value.trim().toUpperCase(), known = meta.instruments.some((i) => i.symbol === s);
      if (!known || watch.has(s)) { $("#add-msg").textContent = known ? `${s} is already on your list.` : isWithheld(s) ? `${s} is withheld by the data check.` : `${s || "That"} is not one of the ${meta.instruments.length} bundled tickers.`; return; }
      watch.add(s); await render(); $("#add input").focus();
    });
  } };
}

/* ---------- router ---------- */
let turn = 0;
async function render() {
  const mine = ++turn;
  const [path, params] = location.hash.replace(/^#\/?/, "").split("?");
  const [page, arg] = path.split("/");
  document.querySelectorAll("nav a").forEach((a) => a.dataset.page === page ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  main.classList.add("loading");
  let view;
  try {
    const pages = { "": overview, breadth, screener: () => screener(params), stock: () => stock(decodeURIComponent(arg || "")), watchlist };
    if (!Object.hasOwn(pages, page)) throw new Error("There is no page at this address.");
    view = await pages[page]();
  } catch (e) {
    view = { title: "Error", html: `<div class="card error"><p style="margin-top:0">${esc(e.message)}</p><a href="#/">Go to the overview</a></div>` };
  }
  if (mine !== turn) return; // a newer navigation won
  document.title = `${view.title} | Wall Street Terminal`;
  main.innerHTML = view.html;
  main.classList.remove("loading");
  if (view.ready) view.ready();
}

/* One line when every ticker passed the data check, otherwise the list of problems. */
function qualityNote({ checked, withheld, warnings }) {
  if (!withheld.length && !warnings.length) return `Data check: all ${checked} tickers passed`;
  const items = (list, note) => list.map((x) => `<li><b>${esc(x.symbol)}</b> ${note}: ${esc(x.reason)}</li>`).join("");
  const parts = [withheld.length && `${withheld.length} of ${checked} tickers withheld`, warnings.length && `${warnings.length} warning${warnings.length > 1 ? "s" : ""}`];
  return `<details open><summary>Data check: ${parts.filter(Boolean).join(", ")}</summary><ul>${items(withheld, "withheld")}${items(warnings, "kept")}</ul></details>`;
}

async function start() {
  const [m, macro] = await Promise.all([get("api/meta"), get("api/macro")]);
  meta = m;
  $("#tickers").innerHTML = m.instruments.map((i) => `<option value="${esc(i.symbol)}">${esc(i.name)}</option>`).join("");
  $("#source").textContent = m.description;
  $("#source").classList.toggle("synthetic", m.synthetic);
  $("#quality").innerHTML = qualityNote(m.quality);
  $("#macro").innerHTML = macro.series.map((s) => `<div class="macro" title="FRED series ${esc(s.id)}"><div class="muted small">${esc(s.name)}</div>
    <div><b>${num(s.value)}${esc(s.unit)}</b></div><div class="muted small">${signed(s.change)} in 1 mo</div>
    <div class="muted small">${s.frequency === "monthly" ? `${MONTHS[s.date.slice(5, 7) - 1]} ${s.date.slice(0, 4)}` : day(s.date).split(",")[0]}</div></div>`).join("");
  $("#jump").addEventListener("submit", (e) => {
    e.preventDefault();
    const s = $("#jump-input").value.trim().toUpperCase();
    if (s) { location.hash = `#/stock/${encodeURIComponent(s)}`; $("#jump-input").value = ""; $("#jump-input").blur(); }
  });
  addEventListener("hashchange", () => { scrollTo(0, 0); render(); });
  addEventListener("storage", (e) => { if (e.key === watch.key) render(); }); // edits from another tab
  render();
}
start().catch((e) => { main.innerHTML = `<div class="card error">${esc(e.message)}</div>`; });
