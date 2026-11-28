import type { AppDefinition } from "@hypr/core";
import { BasketStrategy, validateBasket, type BasketConfig } from "./strategy.ts";

export const basketApp: AppDefinition<BasketConfig> = {
  id: "basket-rebalancer",
  name: "Hypr Basket Rebalancer",
  agentName: "Hypr Basket",
  tagline: "Hold a fixed mix of coins on Hyperliquid and rebalance it automatically when it drifts or on a schedule.",
  description:
    "Pick a few coins and the share of the basket each should be. The bot buys them, then watches the mix: when prices move it apart, it sells some of what went up and buys what went down to bring every coin back to its target. Use real spot tokens (UBTC, UETH, USOL, HYPE) with a USDC cash share, or long perp positions at up to 3× leverage.",
  howItWorks: [
    "Set the mix: the coins in the basket and the share each one should be.",
    "The bot buys in: on Start it spends the basket's USDC at your target weights.",
    "It rebalances: when a coin drifts too far, or on a schedule, it sells first and then buys.",
    "You stay in control: it only trades the basket, never your other coins, and Stop ends it.",
  ],
  fields: [
    {
      key: "mode",
      label: "Hold",
      type: "select",
      group: "Basket",
      options: [
        { value: "spot", label: "Spot tokens (UBTC, UETH, HYPE...)" },
        { value: "perp", label: "Perp positions, long only (1-3×)" },
      ],
      help: "Spot holds the real tokens. Perps hold long positions with USDC as margin.",
    },
    { key: "cashWeight", label: "Cash (USDC)", type: "number", unit: "%", min: 0, max: 99, step: 1, group: "Basket", showIf: { key: "mode", equals: "spot" }, help: "Share of the basket kept as USDC and rebalanced like a coin." },
    {
      key: "spotAllocations",
      label: "Coins and weights",
      type: "allocations",
      kind: "spot",
      group: "Basket",
      showIf: { key: "mode", equals: "spot" },
      help: "Spot pairs priced in USDC. The total below counts coins only: coins plus the cash above must make 100%.",
    },
    { key: "perpAllocations", label: "Coins and weights", type: "allocations", kind: "perp", group: "Basket", showIf: { key: "mode", equals: "perp" }, help: "Perp markets. Weights must add up to 100%." },
    { key: "leverage", label: "Leverage", type: "number", unit: "×", min: 1, max: 3, step: 0.5, group: "Basket", showIf: { key: "mode", equals: "perp" }, help: "Total exposure = basket value × leverage, split by the weights." },
    { key: "basketSize", label: "Basket size", type: "number", unit: "USDC", min: 0, group: "Basket", help: "How much of the account the basket manages. The bot never trades beyond it." },
    {
      key: "trigger",
      label: "Rebalance when",
      type: "select",
      group: "Rebalancing",
      options: [
        { value: "drift", label: "A coin drifts too far from its target" },
        { value: "schedule", label: "On a schedule" },
        { value: "both", label: "Either one" },
      ],
    },
    { key: "driftPp", label: "Drift threshold", type: "number", unit: "pp", min: 0.5, max: 50, step: 0.5, group: "Rebalancing", help: "Percentage points off target. 5 means a 30% coin at 35% or 25%. Used for drift and either." },
    { key: "scheduleHours", label: "Schedule", type: "number", unit: "hours", min: 1, step: 1, group: "Rebalancing", help: "Hours between rebalances. Used for schedule and either." },
    {
      key: "orderType",
      label: "Orders",
      type: "select",
      group: "Orders",
      options: [
        { value: "market", label: "Market (fast, pays the spread)" },
        { value: "limit-then-market", label: "Limit at mid, market after 60 s (cheaper)" },
      ],
      help: "Limit orders are post-only. What is not filled within 60 seconds is cancelled and traded at market.",
    },
    { key: "minTrade", label: "Minimum trade", type: "number", unit: "USDC", min: 10, step: 1, group: "Orders", help: "Smaller differences are left alone. Hyperliquid's minimum order is $10." },
  ],
  defaults: {
    mode: "spot",
    spotAllocations: [
      { coin: "@142", weight: 40 },
      { coin: "@151", weight: 25 },
      { coin: "@156", weight: 10 },
      { coin: "@107", weight: 15 },
    ],
    perpAllocations: [
      { coin: "BTC", weight: 50 },
      { coin: "ETH", weight: 30 },
      { coin: "SOL", weight: 20 },
    ],
    cashWeight: 10,
    basketSize: 1000,
    trigger: "drift",
    driftPp: 5,
    scheduleHours: 24,
    minTrade: 12,
    orderType: "market",
    leverage: 1,
  },
  validate: validateBasket,
  create: () => new BasketStrategy(),
  intervalMs: 10_000,
  riskDefaults: { maxLossUsd: 0, closeOnStop: false },
  warnings: [
    "Rebalancing sells coins that went up and buys coins that went down. If one coin keeps rising, you end up with less of it than if you had just held.",
    "Every rebalance pays trading fees (including the 0.05% Hypr Markets fee) and, with market orders, the spread.",
    "Spot tokens on Hyperliquid such as UBTC, UETH and USOL are wrapped versions of the real coins, backed by a bridge that could fail.",
  ],
};
