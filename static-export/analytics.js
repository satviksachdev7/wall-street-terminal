"use strict";
/* JavaScript port of terminal/analytics.py and the API routes in app.py.
   Edit by hand, and keep it in step with the Python: node scripts/verify_static_export.js
   compares every result. Input is WST_DATA from the generated data.js. */
(() => {
  const INDEXES = ["SPY", "QQQ", "IWM", "DIA"];
  const AVERAGES = [20, 50, 200];
  const YEAR = 252; // trading days
  const MAX_SYMBOLS = 100;

  // Screener rules: field -> [label, unit]
  const FIELDS = {
    dist_sma20: ["Price vs 20-day average", "%"],
    dist_sma50: ["Price vs 50-day average", "%"],
    dist_sma200: ["Price vs 200-day average", "%"],
    chg_1d: ["1-day change", "%"],
    chg_5d: ["5-day change", "%"],
    chg_21d: ["1-month change (21 days)", "%"],
    volume: ["Volume", "M shares"],
    rel_volume: ["Volume vs prior 20-day average", "x"],
  };

  /* ---------- matching Python's arithmetic ---------- */
  // Python rounds exact ties to the even digit; toFixed rounds them away from zero.
  function round(x, digits = 0) {
    const [whole, frac = ""] = x.toFixed(digits + 30).split(".");
    let s = x.toFixed(digits);
    if (/^50*$/.test(frac.slice(digits))) { // exact tie: keep the truncated value if its last digit is even
      const cut = digits ? `${whole}.${frac.slice(0, digits)}` : whole;
      if (+cut.at(-1) % 2 === 0) s = cut;
    }
    return Number(s);
  }
  // Python 3.12+ sums floats with Neumaier compensation.
  function sum(values) {
    let total = 0, c = 0;
    for (const v of values) {
      const t = total + v;
      c += Math.abs(total) >= Math.abs(v) ? (total - t) + v : (v - t) + total;
      total = t;
    }
    return total + c;
  }
  const rnd = (x, n = 2) => x == null ? null : round(x, n);
  const count = (list, test) => list.filter(test).length;
  // First item with the largest / smallest key, like Python's max() and min().
  const pick = (list, better) => list.reduce((a, b) => better(b, a) ? b : a);

  /* ---------- helpers ---------- */
  function sma(values, n) {
    const out = [];
    let total = 0;
    values.forEach((v, i) => {
      total += v;
      if (i >= n) total -= values[i - n];
      out.push(i >= n - 1 ? total / n : null);
    });
    return out;
  }
  const pct = (now, old) => now == null || !old ? null : (now / old - 1) * 100;
  const scale = (x, lo, hi) => Math.max(0, Math.min(100, (x - lo) / (hi - lo) * 100));
  function gaugeLabel(score) {
    for (const [limit, label] of [[25, "Risk-off"], [45, "Cautious"], [55, "Neutral"], [75, "Constructive"]]) if (score < limit) return label;
    return "Risk-on";
  }
  const roundQuote = (q) => Object.fromEntries(Object.entries(q).map(([k, v]) =>
    [k, typeof v !== "number" ? v : k === "volume" || k === "avg_volume" ? round(v) : rnd(v)]));

  class Market {
    constructor(data) {
      this.source = data;
      this.instruments = new Map(data.universe.map((i) => [i.symbol, i]));
      this.stocks = data.universe.filter((i) => i.kind === "stock").map((i) => i.symbol);
      this.data = new Map(data.universe.map(({ symbol }) => [symbol,
        data.bars[symbol].map(([d, open, high, low, close, volume]) => ({ date: data.dates[d], open, high, low, close, volume }))]));
      this.avg = new Map([...this.data].map(([s, bars]) => {
        const close = bars.map((b) => b.close);
        return [s, Object.fromEntries(AVERAGES.map((n) => [n, sma(close, n)]))];
      }));
      this.quotes = new Map([...this.instruments.keys()].map((s) => [s, this.makeQuote(s)]));
      this.asOf = [...this.data.values()].map((b) => b.at(-1).date).sort().at(-1);
      this.history = this.breadthHistory();
    }

    /* ---- per ticker ---- */
    makeQuote(s) {
      const bars = this.data.get(s), ins = this.instruments.get(s), last = bars.at(-1).close;
      const change = (n) => bars.length > n ? pct(last, bars.at(-1 - n).close) : null;
      const prior = bars.slice(-21, -1).map((b) => b.volume), avgVolume = sum(prior) / prior.length;
      const q = {
        symbol: s, name: ins.name, sector: ins.sector, kind: ins.kind,
        date: bars.at(-1).date, price: last, change: last - bars.at(-2).close,
        chg_1d: change(1), chg_5d: change(5), chg_21d: change(21), chg_63d: change(63), chg_252d: change(YEAR),
        volume: bars.at(-1).volume, avg_volume: avgVolume, rel_volume: bars.at(-1).volume / avgVolume,
      };
      for (const n of AVERAGES) {
        const a = this.avg.get(s)[n].at(-1);
        q[`sma${n}`] = a;
        q[`dist_sma${n}`] = pct(last, a);
      }
      return q;
    }
    quote(s) { return roundQuote(this.quotes.get(s)); }
    quotesFor(symbols) {
      return { quotes: symbols.filter((s) => this.quotes.has(s)).map((s) => this.quote(s)), unknown: symbols.filter((s) => !this.quotes.has(s)) };
    }
    stock(s) {
      const bars = this.data.get(s), q = this.quotes.get(s), avg = this.avg.get(s), year = bars.slice(-YEAR);
      const hi = pick(year, (b, a) => b.high > a.high), lo = pick(year, (b, a) => b.low < a.low);
      const recent = bars.slice(-22), rets = recent.slice(1).map((b, i) => Math.log(b.close / recent[i].close));
      const mean = sum(rets) / rets.length;
      const vol = Math.sqrt(sum(rets.map((r) => (r - mean) ** 2)) / (rets.length - 1)) * Math.sqrt(YEAR) * 100;
      const levels = [...AVERAGES.map((n) => [`${n}-day average`, q[`sma${n}`], null]),
        ["52-week high", hi.high, hi.date], ["52-week low", lo.low, lo.date]];
      const last = bars.at(-1);
      return {
        quote: this.quote(s),
        stats: { open: last.open, high: last.high, low: last.low, prev_close: bars.at(-2).close, volatility_21d: rnd(vol, 1) },
        // distance = how far the price sits above (+) or below (-) the level
        levels: levels.map(([name, v, date]) => ({ name, level: rnd(v), distance_pct: rnd(pct(q.price, v)), date })),
        bars: bars.map((b, i) => [b.date, b.open, b.high, b.low, b.close, b.volume, ...AVERAGES.map((n) => rnd(avg[n][i]))]),
        bar_columns: ["date", "open", "high", "low", "close", "volume", "sma20", "sma50", "sma200"],
      };
    }

    /* ---- breadth: stocks only, aligned by date so gaps cannot shift a series ---- */
    breadthHistory() {
      const rows = new Map();
      for (const s of this.stocks) {
        const bars = this.data.get(s), avg = this.avg.get(s);
        for (let i = 1; i < bars.length; i++) {
          const { date, close } = bars[i], prev = bars[i - 1].close;
          if (!rows.has(date)) rows.set(date, { date, advancers: 0, decliners: 0, n: 0, above: { 20: 0, 50: 0, 200: 0 }, of: { 20: 0, 50: 0, 200: 0 } });
          const r = rows.get(date);
          r.n += 1;
          r.advancers += close > prev;
          r.decliners += close < prev;
          for (const n of AVERAGES) if (avg[n][i] != null) { r.of[n] += 1; r.above[n] += close > avg[n][i]; }
        }
      }
      return [...rows.keys()].sort().map((d) => {
        const r = rows.get(d);
        return { ...r, advPct: r.advancers / r.n * 100, pct: Object.fromEntries(AVERAGES.map((n) => [n, r.of[n] ? r.above[n] / r.of[n] * 100 : null])) };
      });
    }
    breadth() {
      const now = this.history.at(-1), size = this.stocks.length, sectors = new Map();
      let highs = 0, lows = 0;
      for (const s of this.stocks) {
        const closes = this.data.get(s).slice(-YEAR).map((b) => b.close), q = this.quotes.get(s);
        highs += closes.at(-1) === Math.max(...closes);
        lows += closes.at(-1) === Math.min(...closes);
        if (!sectors.has(q.sector)) sectors.set(q.sector, { sector: q.sector, stocks: 0, above50: 0 });
        const x = sectors.get(q.sector);
        x.stocks += 1;
        x.above50 += q.dist_sma50 != null && q.dist_sma50 > 0 ? 1 : 0;
      }
      for (const x of sectors.values()) x.pct50 = rnd(x.above50 / x.stocks * 100, 1);
      return {
        as_of: now.date, universe_size: size,
        above: AVERAGES.map((n) => ({ average: n, count: now.above[n], of: now.of[n], pct: rnd(now.pct[n], 1) })),
        advancers: now.advancers, decliners: now.decliners, unchanged: size - now.advancers - now.decliners,
        new_highs_52w: highs, new_lows_52w: lows,
        sectors: [...sectors.values()].sort((a, b) => b.pct50 - a.pct50 || (a.sector < b.sector ? -1 : 1)),
        history: this.history.slice(-YEAR).map((h) => [h.date, rnd(h.pct[50], 1), rnd(h.pct[200], 1)]),
      };
    }

    /* ---- risk gauge: weighted mean of six 0-100 scores, 50% trend and 50% breadth. 100 = risk-on.
       A component without enough history gets no score, and the rest are reweighted. ---- */
    riskGauge() {
      const spy = this.quotes.get("SPY"), now = this.history.at(-1);
      const pairs = INDEXES.map((s) => [this.quotes.get(s).sma50, this.quotes.get(s).sma200]);
      const rising = pairs.flat().includes(null) ? null : count(pairs, ([a, b]) => a > b);
      const last10 = this.history.slice(-10), adv10 = sum(last10.map((h) => h.advPct)) / last10.length;
      // group, name, raw value, unit, value scoring 0, value scoring 100, weight
      const parts = [
        ["Trend", "SPY vs 50-day average", spy.dist_sma50, "%", -5, 5, 15],
        ["Trend", "SPY vs 200-day average", spy.dist_sma200, "%", -10, 10, 20],
        ["Trend", "Index ETFs with 50-day above 200-day", rising, "of 4", 0, 4, 15],
        ["Breadth", "Stocks above 50-day average", now.pct[50], "%", 0, 100, 20],
        ["Breadth", "Stocks above 200-day average", now.pct[200], "%", 0, 100, 15],
        ["Breadth", "Advancing stocks, 10-day average", adv10, "%", 30, 70, 15]];
      const available = sum(parts.filter((p) => p[2] != null).map((p) => p[6]));
      let total = 0;
      const components = parts.map(([group, name, value, unit, lo, hi, weight]) => {
        const score = value == null ? null : scale(value, lo, hi), points = score == null ? null : score * weight / available;
        total += points || 0;
        return { group, name, value: rnd(value), unit, scale: [lo, hi], weight, score: rnd(score, 1), points: rnd(points, 1) };
      });
      return { score: round(total), score_exact: rnd(total), label: gaugeLabel(round(total)), components };
    }
    overview() {
      const { above, advancers, decliners, universe_size } = this.breadth();
      return { as_of: this.asOf, gauge: this.riskGauge(),
        indexes: INDEXES.map((s) => ({ ...this.quote(s), spark: this.data.get(s).slice(-63).map((b) => b.close) })),
        breadth: { above, advancers, decliners, universe_size } };
    }

    /* ---- screener: one rule over the stocks. Volume thresholds are in millions of shares. ---- */
    screen(field, op, value) {
      if (!Object.hasOwn(FIELDS, field)) throw new Error(`unknown field: '${field}'`);
      if (op !== "above" && op !== "below") throw new Error("op must be 'above' or 'below'");
      if (!Number.isFinite(value)) throw new Error("value must be a finite number");
      const limit = field === "volume" ? value * 1e6 : value, up = op === "above";
      const hits = this.stocks.map((s) => this.quotes.get(s)).filter((q) => q[field] != null && (up ? q[field] > limit : q[field] < limit));
      hits.sort((a, b) => up ? b[field] - a[field] : a[field] - b[field]);
      const [label, unit] = FIELDS[field];
      return { rule: { field, op, value, label, unit }, as_of: this.asOf, universe_size: this.stocks.length, count: hits.length, results: hits.map(roundQuote) };
    }

    /* ---- macro ---- */
    macro() {
      const yearBefore = (d) => `${+d.slice(0, 4) - 1}${d.slice(4)}`;
      return { series: this.source.macro.map((m) => {
        let pts = m.points;
        if (m.transform === "yoy") { // match the same month a year earlier, by date
          const by = new Map(pts);
          pts = pts.filter(([d]) => by.has(yearBefore(d))).map(([d, v]) => [d, pct(v, by.get(yearBefore(d)))]);
        }
        const [d, v] = pts.at(-1), back = m.frequency === "monthly" ? 1 : 21;
        const [refD, refV] = pts[Math.max(0, pts.length - 1 - back)];
        return { id: m.id, name: m.name, unit: m.unit, frequency: m.frequency, date: d, value: rnd(v),
          change: rnd(rnd(v) - rnd(refV)), change_since: refD, spark: pts.filter(([day]) => day >= yearBefore(d)).map(([, x]) => rnd(x)) };
      }) };
    }
    meta() {
      return { ...this.source.provider, as_of: this.asOf, quality: this.source.quality,
        instruments: [...this.instruments.values()].map(({ symbol, name, kind }) => ({ symbol, name, kind })),
        fields: Object.entries(FIELDS).map(([id, [label, unit]]) => ({ id, label, unit })) };
    }
  }

  const market = new Market(globalThis.WST_DATA);

  /* Answers the same paths as the Python server's /api/, and throws an Error with the same message. */
  function request(path) {
    const url = new URL(path, "http://local/"), route = url.pathname.replace(/^\/api\//, "");
    const arg = (name) => {
      const v = url.searchParams.getAll(name).find((x) => x !== ""); // Python's parse_qs drops blanks
      if (v === undefined) throw new Error(`missing parameter: ${name}`);
      return v;
    };
    const number = (text) => {
      const t = text.trim();
      if (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return Number(t);
      if (/^[+-]?(nan|inf|infinity)$/i.test(t)) return NaN; // rejected by screen() as not finite
      throw new Error(`could not convert string to float: '${text}'`);
    };
    if (route === "meta") return market.meta();
    if (route === "overview") return market.overview();
    if (route === "breadth") return market.breadth();
    if (route === "macro") return market.macro();
    if (route === "screener") return market.screen(arg("field"), arg("op"), number(arg("value")));
    if (route === "quotes") {
      const symbols = arg("symbols").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
      if (symbols.length > MAX_SYMBOLS) throw new Error(`at most ${MAX_SYMBOLS} symbols`);
      return market.quotesFor([...new Set(symbols)]);
    }
    if (route.startsWith("stock/")) {
      const symbol = decodeURIComponent(route.slice(6)).toUpperCase();
      const held = market.source.quality.withheld.find((x) => x.symbol === symbol);
      if (held) throw new Error(`${symbol} is withheld by the data check: ${held.reason}`);
      if (!market.instruments.has(symbol)) throw new Error(`unknown ticker: ${symbol.slice(0, 20)}`);
      return market.stock(symbol);
    }
    throw new Error("no such endpoint");
  }
  globalThis.WST = { request, round, sum };
})();
