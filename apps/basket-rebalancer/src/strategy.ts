import { MIN_ORDER_USD, stateOf, usd, type Allocation, type MarketData, type OrderIntent, type Side, type Strategy, type StrategyContext, type StrategyStatus } from "@hypr/core";

export interface BasketConfig {
  /** "spot" holds real tokens on Hyperliquid spot; "perp" holds long perp positions. */
  mode: "spot" | "perp";
  /** Spot pairs priced in USDC ("@142" = UBTC/USDC). Used in spot mode. */
  spotAllocations: Allocation[];
  /** Perp coins ("BTC"). Used in perp mode. */
  perpAllocations: Allocation[];
  /** Spot mode: % of the basket kept as USDC. Coin weights + cash = 100. */
  cashWeight: number;
  /** USDC the basket manages. The bot never trades more than this (plus what it has made or lost). */
  basketSize: number;
  trigger: "drift" | "schedule" | "both";
  /** Rebalance when any coin is more than this many percentage points off its target. */
  driftPp: number;
  /** Rebalance every this many hours. */
  scheduleHours: number;
  /** Differences smaller than this (USDC) are left alone. */
  minTrade: number;
  orderType: "market" | "limit-then-market";
  /** Perp mode: total exposure = basket value × leverage (1-3). */
  leverage: number;
}

/** How long a post-only order waits before the bot cancels it and trades at market. */
export const LIMIT_WAIT_MS = 60_000;
const SLIPPAGE = 0.01;
/** Rough taker + builder fee, booked at once and corrected when the real fill arrives. */
const FEE_EST = { spot: 0.0007 + 0.0005, perp: 0.00045 + 0.0005 };
/** Post-only orders sit this far inside the mid (on the passive side) so they rest instead of matching. */
const PASSIVE = 0.0002;
const HOUR = 3_600_000;

interface Amounts {
  size: number;
  cost: number;
  fee: number;
}

/** One order the bot placed, and how much of it is already booked into the basket. */
interface OrderRec {
  oid: number;
  coin: string;
  side: Side;
  placedAt: number;
  /** True while a post-only order may still be on the book. */
  resting: boolean;
  applied: Amounts;
}

interface BasketState {
  started: boolean;
  /** Spot mode: token balances the account already had before Start. Never sold. */
  pre: Record<string, number>;
  /** USDC the basket holds (spot), or basket size + trading cash flow (perps, can be negative). */
  cash: number;
  /** Coins the bot holds, by coin key, from its own fills only. */
  held: Record<string, number>;
  /** Last mid price per coin key. */
  px: Record<string, number>;
  orders: OrderRec[];
  phase: "idle" | "sell" | "buy";
  /** Limit-then-market: post-only orders for the current phase have been sent. */
  limitPosted: boolean;
  phaseAt: number;
  reason: string;
  before: Record<string, number>;
  lastRebalanceAt: number;
  rebalances: number;
  /** The mix right after the first buy-in, to compare against "just holding". */
  startMix: { cash: number; held: Record<string, number> } | null;
  smallLogged: boolean;
  shortLogged: boolean;
}

export function allocationsOf(c: BasketConfig): Allocation[] {
  return (c.mode === "spot" ? c.spotAllocations : c.perpAllocations) ?? [];
}

function exposureMult(c: BasketConfig): number {
  return c.mode === "perp" ? Math.max(1, c.leverage) : 1;
}

/** Leverage set on each perp: at least 2× so a 1× basket still has margin left for fees. */
export function exchangeLeverage(c: BasketConfig, maxLeverage = 50): number {
  return Math.max(1, Math.min(maxLeverage, Math.max(2, Math.ceil(c.leverage))));
}

export function validateBasket(c: BasketConfig, market: MarketData): string[] {
  const p: string[] = [];
  const isSpot = c.mode === "spot";
  const list = allocationsOf(c);
  if (list.length < 2) p.push("Add at least 2 coins to the basket.");
  if (list.some((a) => !a.coin)) p.push("Pick a market for every row, or remove the empty row.");
  const seen = new Set<string>();
  for (const a of list) {
    if (!a.coin) continue;
    const m = market.get(a.coin);
    const label = m?.label ?? a.coin;
    if (seen.has(a.coin)) p.push(`${label} is in the basket twice.`);
    seen.add(a.coin);
    if (!m) p.push(`Unknown market "${a.coin}".`);
    else if (isSpot && (m.kind !== "spot" || !m.label.endsWith("/USDC"))) p.push(`${m.label} is not a spot pair priced in USDC. Pick pairs like UBTC/USDC or HYPE/USDC.`);
    else if (!isSpot && m.kind !== "perp") p.push(`${m.label} is not a perp market.`);
    else if (!isSpot && (m.maxLeverage ?? 1) < Math.ceil(c.leverage)) p.push(`${m.label} allows at most ${m.maxLeverage}× leverage.`);
    if (!(Number(a.weight) > 0)) p.push(`Give ${label} a weight above 0%.`);
  }
  const coinTotal = list.reduce((s, a) => s + (Number(a.weight) || 0), 0);
  if (isSpot) {
    if (!(c.cashWeight >= 0 && c.cashWeight < 100)) p.push("Cash must be between 0% and 99%.");
    const total = coinTotal + (Number(c.cashWeight) || 0);
    if (Math.abs(total - 100) > 0.1) p.push(`Coin weights plus cash add up to ${round1(total)}%. They must add up to 100%.`);
  } else {
    if (Math.abs(coinTotal - 100) > 0.1) p.push(`Coin weights add up to ${round1(coinTotal)}%. They must add up to 100%.`);
    if (!(c.leverage >= 1 && c.leverage <= 3)) p.push("Leverage must be between 1× and 3×.");
  }
  if (!(c.basketSize > 0)) p.push("Enter how much USDC the basket manages.");
  if (!(c.minTrade >= MIN_ORDER_USD)) p.push(`The minimum trade must be at least $${MIN_ORDER_USD}, Hyperliquid's smallest order.`);
  if (c.trigger !== "schedule" && !(c.driftPp > 0)) p.push("Set a drift threshold above 0 percentage points.");
  if (c.trigger !== "drift" && !(c.scheduleHours >= 1)) p.push("Rebalance at most once an hour: set the schedule to 1 hour or more.");
  if (p.length) return p;
  for (const a of list) {
    const target = (a.weight / 100) * c.basketSize * exposureMult(c);
    if (target < c.minTrade) {
      p.push(`${market.get(a.coin)?.label ?? a.coin} would hold only ${usd(target)}, under the ${usd(c.minTrade, 0)} minimum trade. Raise the basket size or this coin's weight.`);
    }
  }
  return p;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Basket value: cash plus the coins the bot holds at the last prices. On perps, cash already carries the cost of the positions. */
export function basketValue(s: Pick<BasketState, "cash" | "held" | "px">, held = s.held, cash = s.cash): number {
  let v = cash;
  for (const [coin, amt] of Object.entries(held)) v += amt * (s.px[coin] ?? 0);
  return v;
}

interface Row {
  coin: string;
  weight: number;
  target: number;
  current: number;
  diff: number;
  /** Current share of the exposure, in %. */
  pct: number;
}

function rows(c: BasketConfig, s: BasketState): Row[] {
  const exposure = basketValue(s) * exposureMult(c);
  return allocationsOf(c).map((a) => {
    const current = (s.held[a.coin] ?? 0) * (s.px[a.coin] ?? 0);
    const target = (a.weight / 100) * exposure;
    return { coin: a.coin, weight: a.weight, target, current, diff: target - current, pct: exposure > 0 ? (current / exposure) * 100 : 0 };
  });
}

function maxDrift(c: BasketConfig, s: BasketState): number {
  return rows(c, s).reduce((m, r) => Math.max(m, Math.abs(r.pct - r.weight)), 0);
}

function ago(ms: number): string {
  if (ms < 60_000) return "just now";
  if (ms < HOUR) return `${Math.floor(ms / 60_000)}m ago`;
  if (ms < 48 * HOUR) return `${Math.floor(ms / HOUR)}h ago`;
  return `${Math.floor(ms / (24 * HOUR))}d ago`;
}

function inTime(ms: number): string {
  if (ms <= 0) return "due now";
  const h = Math.floor(ms / HOUR);
  const m = Math.ceil((ms % HOUR) / 60_000);
  return h ? `in ${h}h ${m}m` : `in ${m}m`;
}

export class BasketStrategy implements Strategy<BasketConfig> {
  private st(ctx: StrategyContext) {
    return stateOf<BasketState>(ctx, () => ({
      started: false,
      pre: {},
      cash: 0,
      held: {},
      px: {},
      orders: [],
      phase: "idle",
      limitPosted: false,
      phaseAt: 0,
      reason: "",
      before: {},
      lastRebalanceAt: 0,
      rebalances: 0,
      startMix: null,
      smallLogged: false,
      shortLogged: false,
    }));
  }

  async start(ctx: StrategyContext, c: BasketConfig): Promise<void> {
    const s = this.st(ctx);
    const account = await ctx.ex.account();
    if (c.mode === "spot") {
      for (const b of account.spot) if (b.token !== "USDC") s.pre[b.token] = b.total;
      const usdc = account.spot.find((b) => b.token === "USDC");
      const free = account.unified ? account.available : Math.max(0, (usdc?.total ?? 0) - (usdc?.hold ?? 0));
      const needed = c.basketSize * (1 - c.cashWeight / 100);
      if (free < needed) {
        throw new Error(
          `The basket needs ${usd(needed)} USDC in your spot balance to buy its coins, but only ${usd(free)} is free there. Move USDC to spot (or use Hyperliquid's one-balance mode) or lower the basket size.`,
        );
      }
    } else {
      for (const a of allocationsOf(c)) {
        const m = ctx.market.require(a.coin);
        await ctx.ex.setLeverage(a.coin, exchangeLeverage(c, m.maxLeverage), !m.onlyIsolated);
      }
      const needed = (c.basketSize * c.leverage) / exchangeLeverage(c);
      if (account.available < needed) throw new Error(`The basket needs about ${usd(needed)} of free margin, but only ${usd(account.available)} is free. Lower the basket size.`);
    }
    s.cash = c.basketSize;
    s.started = true;
    await this.prices(ctx, c, s);
    await this.begin(ctx, c, s, "first buy-in");
  }

  async tick(ctx: StrategyContext, c: BasketConfig): Promise<void> {
    const s = this.st(ctx);
    if (!s.started) return;
    await this.prices(ctx, c, s);
    await this.reconcile(ctx, s);

    if (s.phase !== "idle") {
      const resting = s.orders.filter((o) => o.resting);
      if (resting.length) {
        const open = new Set((await ctx.ex.openOrders()).map((o) => o.oid));
        const expired = ctx.now() - s.phaseAt >= LIMIT_WAIT_MS;
        const cancel: OrderRec[] = [];
        for (const r of resting) {
          if (!open.has(r.oid)) r.resting = false;
          else if (expired) {
            cancel.push(r);
            r.resting = false;
          }
        }
        if (cancel.length) {
          await ctx.ex.cancelOrders(cancel.map((r) => ({ coin: r.coin, oid: r.oid })));
          ctx.log(`${cancel.length} limit order${cancel.length > 1 ? "s" : ""} not filled within ${LIMIT_WAIT_MS / 1000} s: cancelled, trading the rest at market`);
        }
        await this.reconcile(ctx, s);
        if (s.orders.some((o) => o.resting)) return;
      }
      await this.advance(ctx, c, s);
      return;
    }

    if (c.mode === "spot") await this.capToBalances(ctx, c, s);

    const now = ctx.now();
    const drift = maxDrift(c, s);
    let reason = "";
    if (c.trigger !== "drift" && now >= s.lastRebalanceAt + c.scheduleHours * HOUR) reason = "scheduled";
    else if (c.trigger !== "schedule" && drift > c.driftPp) reason = `drift ${drift.toFixed(1)} pp`;
    if (!reason) {
      s.smallLogged = false;
      return;
    }
    if (reason !== "scheduled" && !rows(c, s).some((r) => Math.abs(r.diff) >= c.minTrade)) {
      if (!s.smallLogged) ctx.log(`Drift is ${drift.toFixed(1)} pp, but every trade would be under the ${usd(c.minTrade, 0)} minimum. Waiting.`);
      s.smallLogged = true;
      return;
    }
    s.smallLogged = false;
    await this.begin(ctx, c, s, reason);
  }

  async stop(ctx: StrategyContext): Promise<void> {
    const s = this.st(ctx);
    // The engine cancels the open orders; forget the half-done rebalance.
    for (const o of s.orders) o.resting = false;
    s.phase = "idle";
    s.limitPosted = false;
  }

  /** Mid prices for every coin in the basket. */
  private async prices(ctx: StrategyContext, c: BasketConfig, s: BasketState) {
    const mids = await ctx.market.mids();
    for (const a of allocationsOf(c)) {
      const px = mids[a.coin];
      if (!px || !Number.isFinite(px)) throw new Error(`No price for ${ctx.market.get(a.coin)?.label ?? a.coin}`);
      s.px[a.coin] = px;
    }
  }

  /** Books fills into the basket: real sizes, prices and fees replace the estimates made when the order was sent. */
  private async reconcile(ctx: StrategyContext, s: BasketState) {
    if (!s.orders.length) return;
    const byOid = new Map(s.orders.map((o) => [o.oid, o]));
    const since = Math.min(...s.orders.map((o) => o.placedAt)) - 60_000;
    const totals = new Map<number, Amounts>();
    for (const f of await ctx.ex.fills(since)) {
      if (!byOid.has(f.oid)) continue;
      const t = totals.get(f.oid) ?? { size: 0, cost: 0, fee: 0 };
      t.size += f.size;
      t.cost += f.size * f.price;
      t.fee += f.fee + f.builderFee;
      totals.set(f.oid, t);
    }
    for (const o of s.orders) {
      const t = totals.get(o.oid);
      // Wait until the fills have caught up with what the order result already reported.
      if (!t || t.size + 1e-12 < o.applied.size) continue;
      this.book(s, o, t.size - o.applied.size, t.cost - o.applied.cost, t.fee - o.applied.fee);
    }
    const now = ctx.now();
    s.orders = s.orders.filter((o) => o.resting || now - o.placedAt < 10 * 60_000);
  }

  private book(s: BasketState, o: OrderRec, size: number, cost: number, fee: number) {
    const sign = o.side === "buy" ? 1 : -1;
    s.held[o.coin] = (s.held[o.coin] ?? 0) + sign * size;
    if (Math.abs(s.held[o.coin]!) < 1e-12) s.held[o.coin] = 0;
    s.cash += -sign * cost - fee;
    o.applied = { size: o.applied.size + size, cost: o.applied.cost + cost, fee: o.applied.fee + fee };
  }

  /**
   * Spot: the bot can only hold what is really in the account beyond the tokens that were there before Start (a
   * fee taken in the token, or a manual sale, can leave less). Never counts or sells the trader's own tokens.
   */
  private async capToBalances(ctx: StrategyContext, c: BasketConfig, s: BasketState) {
    const account = await ctx.ex.account();
    for (const a of allocationsOf(c)) {
      const m = ctx.market.get(a.coin);
      const held = s.held[a.coin] ?? 0;
      if (!m || held <= 0) continue;
      const actual = account.spot.find((b) => b.token === m.base)?.total ?? 0;
      const mine = Math.max(0, actual - (s.pre[m.base] ?? 0));
      if (mine + 1e-9 < held) {
        if (held - mine > held * 0.005) ctx.log(`The account has fewer ${m.base} than the bot bought (${+mine.toFixed(8)} of ${+held.toFixed(8)}). The basket now counts ${+mine.toFixed(8)}.`, "warn");
        s.held[a.coin] = mine;
      }
    }
  }

  private async begin(ctx: StrategyContext, c: BasketConfig, s: BasketState, reason: string) {
    s.phase = "sell";
    s.limitPosted = false;
    s.reason = reason;
    s.before = { ...s.held };
    s.shortLogged = false;
    await this.advance(ctx, c, s);
  }

  /** Runs the rebalance forward: sells, then buys. Returns early while post-only orders wait on the book. */
  private async advance(ctx: StrategyContext, c: BasketConfig, s: BasketState) {
    while (s.phase !== "idle") {
      const side: Side = s.phase;
      if (c.orderType === "limit-then-market" && !s.limitPosted) {
        s.limitPosted = true;
        s.phaseAt = ctx.now();
        const intents = await this.intents(ctx, c, s, side);
        if (intents.length) {
          await this.send(
            ctx,
            c,
            s,
            intents.map((i) => {
              const px = s.px[i.coin]!;
              return { ...i, type: "limit" as const, tif: "Alo" as const, price: ctx.market.roundPrice(i.coin, side === "buy" ? px * (1 - PASSIVE) : px * (1 + PASSIVE)) };
            }),
          );
          if (s.orders.some((o) => o.resting)) return;
        }
      }
      // Market orders: the whole trade, or what the limit orders did not fill.
      const intents = await this.intents(ctx, c, s, side);
      if (intents.length) await this.send(ctx, c, s, intents);
      s.limitPosted = false;
      if (side === "sell") s.phase = "buy";
      else this.finish(ctx, c, s);
    }
  }

  private async send(ctx: StrategyContext, c: BasketConfig, s: BasketState, intents: OrderIntent[]) {
    const res = await ctx.ex.placeOrders(intents);
    for (const r of res) {
      if (r.status === "rejected") continue;
      const o: OrderRec = { oid: r.oid, coin: r.intent.coin, side: r.intent.side, placedAt: ctx.now(), resting: r.status === "resting", applied: { size: 0, cost: 0, fee: 0 } };
      if (r.status === "filled") {
        const cost = r.filledSize * r.avgPx;
        this.book(s, o, r.filledSize, cost, cost * FEE_EST[c.mode]);
      }
      s.orders.push(o);
    }
    await this.reconcile(ctx, s);
  }

  /** The orders that move the basket toward its targets on one side, at the current prices. */
  private async intents(ctx: StrategyContext, c: BasketConfig, s: BasketState, side: Side): Promise<OrderIntent[]> {
    await this.prices(ctx, c, s);
    const all = rows(c, s);
    const out: OrderIntent[] = [];
    let spot: { free: Record<string, number>; usdc: number } | null = null;
    if (c.mode === "spot") {
      const account = await ctx.ex.account();
      const usdc = account.spot.find((b) => b.token === "USDC");
      const free: Record<string, number> = {};
      for (const b of account.spot) free[b.token] = Math.max(0, b.total - b.hold - (s.pre[b.token] ?? 0));
      spot = { free, usdc: account.unified ? account.available : Math.max(0, (usdc?.total ?? 0) - (usdc?.hold ?? 0)) };
    }
    if (side === "sell") {
      for (const r of all) {
        if (-r.diff < c.minTrade) continue;
        const px = s.px[r.coin]!;
        let size = Math.min(-r.diff / px, s.held[r.coin] ?? 0);
        if (spot) size = Math.min(size, spot.free[ctx.market.require(r.coin).base] ?? 0);
        size = ctx.market.roundSize(r.coin, size);
        if (size * px < MIN_ORDER_USD) continue;
        out.push({ coin: r.coin, side: "sell", size, type: "market", slippage: SLIPPAGE, tag: "rebalance sell" });
      }
      return out;
    }
    let buys = all.filter((r) => r.diff >= c.minTrade).map((r) => ({ coin: r.coin, usd: r.diff }));
    if (spot) {
      const total = buys.reduce((a, b) => a + b.usd, 0);
      const budget = Math.max(0, Math.min(s.cash, spot.usdc)) / (1 + FEE_EST.spot);
      if (spot.usdc < s.cash * 0.98 && total > spot.usdc && !s.shortLogged) {
        ctx.log(`Only ${usd(spot.usdc)} USDC is free in the spot balance (the basket has ${usd(s.cash)}). Buying less.`, "warn");
        s.shortLogged = true;
      }
      if (total > budget) buys = buys.map((b) => ({ ...b, usd: (b.usd * budget) / total })).filter((b) => b.usd >= c.minTrade);
    }
    for (const b of buys) {
      const px = s.px[b.coin]!;
      const size = ctx.market.roundSize(b.coin, b.usd / px);
      if (size * px < MIN_ORDER_USD) continue;
      out.push({ coin: b.coin, side: "buy", size, type: "market", slippage: SLIPPAGE, tag: "rebalance buy" });
    }
    return out;
  }

  private finish(ctx: StrategyContext, c: BasketConfig, s: BasketState) {
    s.phase = "idle";
    s.limitPosted = false;
    s.lastRebalanceAt = ctx.now();
    const moves: string[] = [];
    for (const a of allocationsOf(c)) {
      const d = (s.held[a.coin] ?? 0) - (s.before[a.coin] ?? 0);
      const px = s.px[a.coin] ?? 0;
      if (Math.abs(d * px) < 1) continue;
      const name = ctx.market.get(a.coin)?.base ?? a.coin;
      moves.push(`${d > 0 ? "bought" : "sold"} ${+Math.abs(d).toFixed(8)} ${name} (${usd(Math.abs(d * px), 0)})`);
    }
    if (!s.startMix) s.startMix = { cash: s.cash, held: { ...s.held } };
    if (!moves.length) {
      ctx.log(`Checked the basket (${s.reason}): nothing to trade, every difference is under the ${usd(c.minTrade, 0)} minimum.`);
      return;
    }
    s.rebalances++;
    ctx.log(`Rebalanced (${s.reason}): ${moves.join(", ")} · basket ${usd(basketValue(s))} · max drift now ${maxDrift(c, s).toFixed(1)} pp`);
  }

  status(ctx: StrategyContext, c: BasketConfig): StrategyStatus {
    const s = this.st(ctx);
    const list = allocationsOf(c);
    const kind = c.mode === "spot" ? "spot" : `perp (${c.leverage}×)`;
    const V = basketValue(s);
    const label = (coin: string) => {
      const m = ctx.market.get(coin);
      return m ? (m.kind === "spot" ? m.base : m.label) : coin;
    };
    if (!s.started) {
      return {
        headline: `${list.length}-coin ${kind} basket · ${usd(c.basketSize, 0)} · starts when you press Start`,
        tables: [
          {
            title: "Basket",
            columns: ["Coin", "Target %", "Current %", "Value", "Drift"],
            rows: [...list.map((a) => [label(a.coin), `${a.weight}%`, "-", "-", "-"]), ...(c.mode === "spot" ? [["USDC (cash)", `${c.cashWeight}%`, "-", "-", "-"]] : [])],
          },
        ],
        notes: ["On Start the bot buys the coins from USDC at your target weights."],
      };
    }
    const now = ctx.now();
    const all = rows(c, s);
    const drift = maxDrift(c, s);
    const when = s.lastRebalanceAt ? `rebalanced ${ago(now - s.lastRebalanceAt)}` : "buying in";
    const change = V - c.basketSize;
    const hold = s.startMix ? basketValue(s, s.startMix.held, s.startMix.cash) : null;
    const next = c.trigger === "drift" ? "On drift" : inTime(s.lastRebalanceAt + c.scheduleHours * HOUR - now);
    const nextHint = `${c.trigger === "drift" ? `When a coin is ${c.driftPp} pp off. ` : c.trigger === "both" ? `Or sooner at ${c.driftPp} pp drift. ` : ""}${s.rebalances} rebalance${s.rebalances === 1 ? "" : "s"} so far`;
    const exposure = all.reduce((a, r) => a + r.current, 0);
    const pct = (n: number) => (Math.abs(n) < 0.05 ? "0.0" : (n > 0 ? "+" : "") + n.toFixed(1));
    const tableRows: (string | number)[][] = all.map((r) => [label(r.coin), `${r.weight}%`, `${r.pct.toFixed(1)}%`, usd(r.current), `${pct(r.pct - r.weight)} pp`]);
    if (c.mode === "spot") {
      const cashPct = V > 0 ? (s.cash / V) * 100 : 0;
      tableRows.push(["USDC (cash)", `${c.cashWeight}%`, `${cashPct.toFixed(1)}%`, usd(s.cash), `${pct(cashPct - c.cashWeight)} pp`]);
    }
    return {
      headline: `${list.length}-coin ${kind} basket · ${usd(V, 0)} · ${when}${s.phase !== "idle" ? " · rebalancing now" : ""}`,
      metrics: [
        { label: "Basket value", value: usd(V), hint: c.mode === "perp" ? `Exposure ${usd(exposure, 0)}` : `Started with ${usd(c.basketSize, 0)}` },
        { label: "Change since start", value: usd(change), tone: change > 0 ? "up" : change < 0 ? "down" : "neutral", hint: `${pct((change / c.basketSize) * 100)}% after fees` },
        hold == null
          ? { label: "Versus just holding", value: "-", hint: "Shows after the first buy-in" }
          : { label: "Versus just holding", value: usd(V - hold), tone: V - hold > 0 ? "up" : V - hold < 0 ? "down" : "neutral", hint: `The starting mix, never rebalanced, would be worth ${usd(hold)}` },
        { label: "Max drift now", value: `${drift.toFixed(1)} pp`, tone: c.trigger !== "schedule" && drift > c.driftPp ? "warn" : "neutral" },
        { label: "Next rebalance", value: next, hint: nextHint },
      ],
      tables: [{ title: "Basket", columns: ["Coin", "Target %", "Current %", "Value", "Drift"], rows: tableRows, empty: "The basket shows here after you start." }],
      notes: [
        c.mode === "spot"
          ? "The basket only counts what this bot bought. Tokens you held before Start are never sold."
          : "Perp basket value is the basket size plus the bot's profit and loss on its positions, after fees (funding not included).",
        "Rebalancing sells what went up and buys what went down. Fees are taken out of the basket value.",
      ],
    };
  }
}
