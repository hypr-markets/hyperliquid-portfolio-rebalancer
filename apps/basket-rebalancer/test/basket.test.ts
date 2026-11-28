import { describe, expect, it } from "vitest";
import { BotEngine, PaperExchange, type RiskLimits } from "@hypr/core";
import { fakeMarket } from "../../../packages/core/test/fixtures.ts";
import { basketApp } from "../src/app.ts";
import { LIMIT_WAIT_MS, validateBasket, type BasketConfig } from "../src/strategy.ts";

const risk: RiskLimits = { maxLossUsd: 0, maxOrderUsd: 0, maxPositionUsd: 0, closeOnStop: false };

// UBTC/USDC (@142) at 100,000 and HYPE/USDC (@107) at 40 in the fake market.
const spot: BasketConfig = {
  mode: "spot",
  spotAllocations: [
    { coin: "@142", weight: 50 },
    { coin: "@107", weight: 40 },
  ],
  perpAllocations: [
    { coin: "BTC", weight: 60 },
    { coin: "ETH", weight: 40 },
  ],
  cashWeight: 10,
  basketSize: 2000,
  trigger: "drift",
  driftPp: 5,
  scheduleHours: 24,
  minTrade: 12,
  orderType: "market",
  leverage: 2,
};

async function setup(opts: { clock?: () => number; balance?: number } = {}) {
  const { info, market } = await fakeMarket();
  const paper = new PaperExchange(market, opts.balance ?? 10_000, undefined, opts.clock);
  const engine = new BotEngine({ app: basketApp, exchange: paper, market, now: opts.clock });
  return { info, market, paper, engine };
}

const bal = async (paper: PaperExchange, token: string) => (await paper.account()).spot.find((b) => b.token === token)?.total ?? 0;
const row = (engine: BotEngine<BasketConfig>, coin: string) => engine.status().strategy.tables![0]!.rows.find((r) => r[0] === coin)!;
const metric = (engine: BotEngine<BasketConfig>, label: string) => engine.status().strategy.metrics!.find((m) => m.label === label)!.value;
const logs = (engine: BotEngine<BasketConfig>) => engine.recentLogs().map((l) => l.message);

describe("settings", () => {
  it("accepts a sound basket and explains what is wrong with a bad one", async () => {
    const { market } = await fakeMarket();
    expect(validateBasket(spot, market)).toEqual([]);
    expect(validateBasket({ ...spot, mode: "perp" }, market)).toEqual([]);
    expect(validateBasket({ ...spot, cashWeight: 20 }, market).join()).toMatch(/add up to 110%/);
    expect(validateBasket({ ...spot, spotAllocations: [{ coin: "@142", weight: 90 }] }, market).join()).toMatch(/at least 2 coins/);
    expect(validateBasket({ ...spot, spotAllocations: [{ coin: "@142", weight: 45 }, { coin: "@142", weight: 45 }] }, market).join()).toMatch(/twice/);
    expect(validateBasket({ ...spot, spotAllocations: [{ coin: "@142", weight: 45 }, { coin: "BTC", weight: 45 }] }, market).join()).toMatch(/not a spot pair/);
    expect(validateBasket({ ...spot, perpAllocations: [{ coin: "BTC", weight: 50 }, { coin: "@107", weight: 50 }], mode: "perp" }, market).join()).toMatch(/not a perp/);
    expect(validateBasket({ ...spot, mode: "perp", leverage: 5 }, market).join()).toMatch(/between 1× and 3×/);
    expect(validateBasket({ ...spot, minTrade: 5 }, market).join()).toMatch(/at least \$10/);
    expect(validateBasket({ ...spot, basketSize: 25 }, market).join()).toMatch(/under the \$12 minimum/);
  });
});

describe("spot basket on practice money", () => {
  it("buys into the target weights on Start", async () => {
    const { paper, engine } = await setup();
    await engine.start(spot, risk);
    // 50% of $2,000 in UBTC at 100,000 and 40% in HYPE at 40.
    expect(await bal(paper, "UBTC")).toBeCloseTo(0.01, 6);
    expect(await bal(paper, "HYPE")).toBeCloseTo(20, 2);
    await engine.tick();
    const ubtc = row(engine, "UBTC");
    expect(Number(String(ubtc[2]).replace("%", ""))).toBeCloseTo(50, 0);
    expect(Number(String(row(engine, "HYPE")[2]).replace("%", ""))).toBeCloseTo(40, 0);
    expect(Number(String(row(engine, "USDC (cash)")[2]).replace("%", ""))).toBeCloseTo(10, 0);
    expect(engine.status().strategy.headline).toMatch(/^2-coin spot basket · \$2,0\d\d|^2-coin spot basket · \$1,99\d/);
    expect(metric(engine, "Versus just holding")).toBe("$0.00");
  });

  it("sells the winner and buys the laggard when a coin drifts past the threshold", async () => {
    const { info, paper, engine } = await setup();
    await engine.start(spot, risk);
    await engine.tick();
    const ubtc0 = await bal(paper, "UBTC");
    const hype0 = await bal(paper, "HYPE");
    info.mids["@107"] = 60; // HYPE +50%: about 50% of the basket against a 40% target
    await engine.tick();
    expect(await bal(paper, "HYPE")).toBeLessThan(hype0);
    expect(await bal(paper, "UBTC")).toBeGreaterThan(ubtc0);
    const summary = logs(engine).find((m) => /^Rebalanced \(drift .* pp\):/.test(m)) ?? "";
    expect(summary).toMatch(/sold [\d.]+ HYPE/);
    expect(summary).toMatch(/bought [\d.]+ UBTC/);
    const drift = Number(metric(engine, "Max drift now").replace(" pp", ""));
    expect(drift).toBeLessThan(1);
    // Right after the move, rebalancing has only cost fees against just holding.
    expect(metric(engine, "Versus just holding")).toMatch(/^-\$\d/);
  });

  it("leaves differences under the minimum trade alone", async () => {
    const { info, paper, engine } = await setup();
    await engine.start({ ...spot, driftPp: 0.3 }, risk);
    await engine.tick();
    const fills = (await paper.fills(0)).length;
    info.mids["@107"] = 40.6; // HYPE +1.5%: 0.4 pp of drift, but only an ~$8 trade
    await engine.tick();
    await engine.tick();
    expect((await paper.fills(0)).length).toBe(fills);
    const msgs = logs(engine).filter((m) => /under the \$12 minimum/.test(m));
    expect(msgs).toHaveLength(1); // said once, not every tick
    info.mids["@107"] = 42; // +5%: now worth trading
    await engine.tick();
    const all = await paper.fills(0);
    expect(all.length).toBeGreaterThan(fills);
    expect(all.every((f) => f.size * f.price >= 10)).toBe(true);
  });

  it("rebalances on a schedule using the engine clock", async () => {
    let t = Date.now();
    const clock = () => t;
    const { info, paper, engine } = await setup({ clock });
    await engine.start({ ...spot, trigger: "schedule", scheduleHours: 4 }, risk);
    await engine.tick();
    const n0 = (await paper.fills(0)).length;
    info.mids["@107"] = 60; // would trigger on drift, but this run is schedule only
    t += 60 * 60_000;
    await engine.tick();
    expect((await paper.fills(0)).length).toBe(n0);
    expect(metric(engine, "Next rebalance")).toMatch(/^in 3h/);
    t += 3 * 60 * 60_000 + 1000;
    await engine.tick();
    expect((await paper.fills(0)).length).toBeGreaterThan(n0);
    expect(logs(engine).some((m) => m.startsWith("Rebalanced (scheduled)"))).toBe(true);
    expect(engine.status().strategy.headline).toMatch(/rebalanced just now/);
  });

  it("never sells tokens the account held before Start", async () => {
    const { info, paper, engine } = await setup();
    await paper.placeOrders([{ coin: "@107", side: "buy", size: 20, type: "market" }]); // the trader's own HYPE
    const own = await bal(paper, "HYPE");
    await engine.start({ ...spot, spotAllocations: [{ coin: "@142", weight: 50 }, { coin: "@107", weight: 50 }], cashWeight: 0, basketSize: 1000 }, risk);
    // The trader's HYPE does not count toward the basket: the bot still buys its full $500.
    expect((await bal(paper, "HYPE")) - own).toBeCloseTo(12.49, 1);
    await engine.tick();
    for (const px of [400, 40, 2000]) {
      info.mids["@107"] = px;
      await engine.tick();
      expect(await bal(paper, "HYPE")).toBeGreaterThanOrEqual(own - 1e-9);
    }
    // The trader sells more HYPE than they had before Start. What is left counts as theirs, so the bot holds no
    // HYPE any more and does not sell any, even after HYPE doubles.
    await paper.placeOrders([{ coin: "@107", side: "sell", size: own + 1, type: "market" }]);
    const left = await bal(paper, "HYPE");
    const n = logs(engine).length;
    info.mids["@107"] = 4000;
    await engine.tick();
    expect(await bal(paper, "HYPE")).toBeGreaterThanOrEqual(left);
    expect(logs(engine).slice(n).some((m) => /^Sell .* HYPE/.test(m))).toBe(false);
    expect(logs(engine).some((m) => /fewer HYPE than the bot bought/.test(m))).toBe(true);
  });

  it("posts limit orders at mid and switches to market after 60 seconds", async () => {
    let t = Date.now();
    const clock = () => t;
    const { info, paper, engine } = await setup({ clock });
    await engine.start({ ...spot, orderType: "limit-then-market" }, risk);
    expect((await paper.openOrders()).length).toBe(2);
    expect(await bal(paper, "UBTC")).toBe(0);
    info.mids["@107"] = 39.9; // the HYPE bid fills as a maker
    t += 10_000;
    await engine.tick();
    expect(await bal(paper, "HYPE")).toBeGreaterThan(19);
    expect((await paper.openOrders()).length).toBe(1);
    t += LIMIT_WAIT_MS;
    await engine.tick();
    expect((await paper.openOrders()).length).toBe(0);
    expect(await bal(paper, "UBTC")).toBeCloseTo(0.01, 4);
    expect(logs(engine).some((m) => /not filled within 60 s/.test(m))).toBe(true);
    expect(logs(engine).some((m) => m.startsWith("Rebalanced (first buy-in)"))).toBe(true);
  });
});

describe("perp basket on practice money", () => {
  it("holds notional = weight × basket value × leverage and rebalances after a move", async () => {
    const { info, paper, engine } = await setup();
    const c: BasketConfig = { ...spot, mode: "perp", basketSize: 1000, leverage: 2 };
    await engine.start(c, risk);
    let pos = (await paper.account()).positions;
    // $1,000 × 2 = $2,000 exposure: 60% BTC at 100,000, 40% ETH at 4,000.
    expect(pos.find((p) => p.coin === "BTC")!.size).toBeCloseTo(0.012, 5);
    expect(pos.find((p) => p.coin === "ETH")!.size).toBeCloseTo(0.2, 4);
    await engine.tick();
    expect(engine.status().strategy.headline).toMatch(/^2-coin perp \(2×\) basket/);

    info.mids.BTC = 130_000; // BTC +30%: basket ≈ $1,360, BTC is ~66% of the exposure
    info.mids.ETH = 4000;
    await engine.tick();
    pos = (await paper.account()).positions;
    const btc = pos.find((p) => p.coin === "BTC")!.size * 130_000;
    const eth = pos.find((p) => p.coin === "ETH")!.size * 4000;
    const value = Number(metric(engine, "Basket value").replace(/[$,]/g, ""));
    expect(value).toBeGreaterThan(1340);
    expect(value).toBeLessThan(1365);
    expect(btc / (2 * value)).toBeCloseTo(0.6, 1);
    expect(eth / (2 * value)).toBeCloseTo(0.4, 1);
    expect(pos.every((p) => p.size > 0)).toBe(true);
  });
});
