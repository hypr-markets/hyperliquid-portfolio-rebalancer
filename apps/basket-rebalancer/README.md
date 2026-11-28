# Hypr Basket Rebalancer

A free desktop app for Mac, Windows and Linux that holds a fixed mix of coins on [Hyperliquid](https://hyperliquid.xyz) and rebalances it for you. Made by [Hypr Markets](https://app.hypr.markets).

## What it does

You choose a few coins and the share of the basket each one should be, for example 40% UBTC, 25% UETH, 10% USOL, 15% HYPE and 10% USDC cash. On Start the bot buys the coins from USDC at those weights. Then it watches the mix. When prices pull it apart, it sells some of what went up and buys what went down, so every coin is back at its target.

- **Spot mode** holds the real tokens on Hyperliquid spot (UBTC/USDC, UETH/USDC, USOL/USDC, HYPE/USDC and any other USDC pair), plus an optional USDC cash share.
- **Perp mode** holds long perp positions instead, at 1× to 3× total leverage. Each coin's position is its weight × basket value × leverage, and the basket value is the basket size plus the bot's profit or loss.
- **When to rebalance:** when any coin is more than a set number of percentage points off its target (drift), every N hours (schedule), or either.
- **Orders:** market orders, or post-only limit orders at the mid price that switch to market after 60 seconds if they have not filled.
- **Sells first, then buys,** so the cash from the sells pays for the buys. Differences under the minimum trade (default $12; Hyperliquid's smallest order is $10) are left alone.
- **Only the basket is touched.** The basket size caps what the bot trades. It tracks the coins it bought itself and never sells tokens you held before you pressed Start.
- **The dashboard** shows the basket value, the change since start, how it compares with just holding the starting mix (the rebalancing gain or cost), the current drift and when the next rebalance is due.

## Download

| System | File |
| --- | --- |
| Mac | [Hypr-Basket-Rebalancer-mac.dmg](https://github.com/hypr-markets/hypr-basket-rebalancer/releases/latest/download/Hypr-Basket-Rebalancer-mac.dmg) |
| Windows | [Hypr-Basket-Rebalancer-windows-setup.exe](https://github.com/hypr-markets/hypr-basket-rebalancer/releases/latest/download/Hypr-Basket-Rebalancer-windows-setup.exe) |
| Linux | [Hypr-Basket-Rebalancer-linux.AppImage](https://github.com/hypr-markets/hypr-basket-rebalancer/releases/latest/download/Hypr-Basket-Rebalancer-linux.AppImage) |

The builds are not code-signed yet. On Windows, if SmartScreen warns you, choose **More info**, then **Run anyway**.
On a Mac, open the app once, choose **Done** when macOS says it cannot verify it, then go to **System Settings >
Privacy & Security** and choose **Open Anyway**.

## Practice mode first

The app opens in practice mode: live Hyperliquid prices with pretend money. Nothing is signed or sent. Practice fills are a little pessimistic and include every fee the live app pays, but they do not model the order book, so live results will differ.

## Connecting your account

1. In the app, choose **Live** and create a trading key. The key is made and kept on your computer. It can place and cancel orders but **cannot withdraw** your funds.
2. Approve the key and the Hypr Markets fee with your wallet on [app.hypr.markets/tools/connect](https://app.hypr.markets/tools/connect).
3. Spot mode buys with the USDC in your **spot** balance. Move USDC from perps to spot first, unless your account uses Hyperliquid's unified (one-balance) mode, where one balance serves both.

## Fees

The app is free. Every live order includes a **0.05% Hypr Markets builder fee** (builder address `0xeA6Ffd17204a06133a91482B15A185CfAD5E743a`) on top of Hyperliquid's own trading fees. You approve this fee once when you connect. Practice mode shows the same fees so you can see their effect.

## Build from source

```
npm install
node scripts/build-app.mjs basket-rebalancer
npx electron apps/basket-rebalancer
```

Run the tests with `npx vitest run apps/basket-rebalancer`.

## Risks

- **Rebalancing sells winners and buys losers.** If one coin keeps rising, a rebalanced basket ends up with less of it than simply holding would have. If a coin keeps falling, the bot keeps buying more of it.
- **Every rebalance costs fees** (Hyperliquid's fee plus the 0.05% builder fee) and, with market orders, the spread and some slippage. Rebalancing often on a small basket can cost more than it gains.
- **Wrapped tokens.** Spot tokens such as UBTC, UETH and USOL are wrapped versions of the real coins, backed by a bridge. If the bridge fails, they can lose their value.
- **Perp mode uses leverage.** Losses grow with leverage, positions can be liquidated, and funding is paid while you hold longs. Perp positions on the same coin as your own trades share one position on Hyperliquid.
- **The app must be running** to rebalance. Nothing happens while your computer is off.
- Crypto prices can fall fast. Only use money you can afford to lose. Nothing here is financial advice, and past results do not promise future ones.

## License

MIT
