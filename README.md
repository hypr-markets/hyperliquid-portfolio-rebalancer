<!-- hypr:header -->
<p align="center">
  <a href="https://hypr.markets?utm_source=github&utm_medium=basket-rebalancer&utm_campaign=readme&utm_content=logo"><img src="docs/hypr-markets-logo.png" alt="Hypr Markets" width="72" height="72"></a>
</p>

<h1 align="center">Hyperliquid Portfolio Rebalancer</h1>

<p align="center"><b>Hold a target crypto mix and rebalance automatically.</b><br>Free and open source, for Mac, Windows and Linux. Made by <a href="https://hypr.markets?utm_source=github&utm_medium=basket-rebalancer&utm_campaign=readme&utm_content=byline">Hypr Markets</a>.</p>

<p align="center">
  <a href="https://github.com/hypr-markets/hyperliquid-portfolio-rebalancer/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/hypr-markets/hyperliquid-portfolio-rebalancer?label=release&color=9ABFBB"></a>
  <a href="https://github.com/hypr-markets/hyperliquid-portfolio-rebalancer/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/hypr-markets/hyperliquid-portfolio-rebalancer/total?color=8FB3D4"></a>
  <img alt="Platforms" src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-30343C">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-30343C"></a>
</p>

<p align="center">
  <a href="https://github.com/hypr-markets/hyperliquid-portfolio-rebalancer/releases/latest/download/Hypr-Basket-Rebalancer-mac.dmg"><b>Download for Mac</b></a> &nbsp;·&nbsp;
  <a href="https://github.com/hypr-markets/hyperliquid-portfolio-rebalancer/releases/latest/download/Hypr-Basket-Rebalancer-windows-setup.exe"><b>Download for Windows</b></a> &nbsp;·&nbsp;
  <a href="https://github.com/hypr-markets/hyperliquid-portfolio-rebalancer/releases/latest/download/Hypr-Basket-Rebalancer-linux.AppImage">Linux</a> &nbsp;·&nbsp;
  <a href="https://app.hypr.markets/tools/hyperliquid-portfolio-rebalancer?utm_source=github&utm_medium=basket-rebalancer&utm_campaign=readme&utm_content=title">Website</a>
</p>

<p align="center"><img src="docs/screenshot-dashboard.png" alt="Hyperliquid Portfolio Rebalancer dashboard running in practice mode" width="900"></p>
<!-- /hypr:header -->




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
| Mac | [Hypr-Basket-Rebalancer-mac.dmg](https://github.com/hypr-markets/hyperliquid-portfolio-rebalancer/releases/latest/download/Hypr-Basket-Rebalancer-mac.dmg) |
| Windows | [Hypr-Basket-Rebalancer-windows-setup.exe](https://github.com/hypr-markets/hyperliquid-portfolio-rebalancer/releases/latest/download/Hypr-Basket-Rebalancer-windows-setup.exe) |
| Linux | [Hypr-Basket-Rebalancer-linux.AppImage](https://github.com/hypr-markets/hyperliquid-portfolio-rebalancer/releases/latest/download/Hypr-Basket-Rebalancer-linux.AppImage) |

The builds are not code-signed yet. On Windows, if SmartScreen warns you, choose **More info**, then **Run anyway**.
On a Mac, open the app once, choose **Done** when macOS says it cannot verify it, then go to **System Settings >
Privacy & Security** and choose **Open Anyway**.

## Practice mode first

The app opens in practice mode: live Hyperliquid prices with pretend money. Nothing is signed or sent. Practice fills are a little pessimistic and include every fee the live app pays, but they do not model the order book, so live results will differ.

## Connecting your account

1. In the app, choose **Live** and create a trading key. The key is made and kept on your computer. It can place and cancel orders but **cannot withdraw** your funds.
2. Approve the key with your wallet on [app.hypr.markets/tools/connect](https://app.hypr.markets/tools/connect).
3. Spot mode buys with the USDC in your **spot** balance. Move USDC from perps to spot first, unless your account uses Hyperliquid's unified (one-balance) mode, where one balance serves both.

## Build from source

```
npm install
node scripts/build-app.mjs basket-rebalancer
npx electron apps/basket-rebalancer
```

Run the tests with `npx vitest run apps/basket-rebalancer`.

## Risks

- **Rebalancing sells winners and buys losers.** If one coin keeps rising, a rebalanced basket ends up with less of it than simply holding would have. If a coin keeps falling, the bot keeps buying more of it.
- **Every rebalance costs fees** and, with market orders, the spread and some slippage. Rebalancing often on a small basket can cost more than it gains.
- **Wrapped tokens.** Spot tokens such as UBTC, UETH and USOL are wrapped versions of the real coins, backed by a bridge. If the bridge fails, they can lose their value.
- **Perp mode uses leverage.** Losses grow with leverage, positions can be liquidated, and funding is paid while you hold longs. Perp positions on the same coin as your own trades share one position on Hyperliquid.
- **The app must be running** to rebalance. Nothing happens while your computer is off.
- Crypto prices can fall fast. Only use money you can afford to lose. Nothing here is financial advice, and past results do not promise future ones.

<!-- hypr:more -->
## Screenshots

<p align="center"><img src="docs/screenshot-welcome.png" alt="Welcome screen: practice mode or connect your Hyperliquid account" width="900"></p>

## More free Hyperliquid tools by Hypr Markets

- [Hyperliquid Grid Bot](https://github.com/hypr-markets/hyperliquid-grid-bot): free grid trading bot for Hyperliquid perps and spot.
- [Hyperliquid Copy Trading Bot](https://github.com/hypr-markets/hyperliquid-copy-trading-bot): copy any Hyperliquid wallet or vault automatically.
- [Hyperliquid Trading Bot](https://github.com/hypr-markets/hyperliquid-trading-bot): EMA cross, RSI, breakout and DCA strategies with stop-loss and take-profit.
- [Hyperliquid Martingale & DCA Bot](https://github.com/hypr-markets/hyperliquid-martingale-dca-bot): safety orders, a take-profit that follows the average, and a stop-loss.
- [Hyperliquid Funding Rate Arbitrage Bot](https://github.com/hypr-markets/hyperliquid-funding-rate-arbitrage-bot): delta-neutral spot long + perp short that collects funding.
- [Hyperliquid Telegram & Discord Signal Bot](https://github.com/hypr-markets/hyperliquid-telegram-discord-signal-bot): auto-trade Telegram and Discord signals on Hyperliquid.

All apps, guides and calculators: [hypr.markets](https://hypr.markets?utm_source=github&utm_medium=basket-rebalancer&utm_campaign=readme&utm_content=more) · [Free Hyperliquid tools](https://app.hypr.markets/downloads?utm_source=github&utm_medium=basket-rebalancer&utm_campaign=readme&utm_content=more) · [Hyperliquid calculators](https://app.hypr.markets/tools?utm_source=github&utm_medium=basket-rebalancer&utm_campaign=readme&utm_content=more)
<!-- /hypr:more -->

## License

MIT
