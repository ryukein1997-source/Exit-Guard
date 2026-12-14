// Single rename point: product name is not locked yet
// (candidates: "ExitGuard" vs "Can I Sell This?"). Change here only.
export const PRODUCT_NAME = "ExitGuard";
export const PRODUCT_TAGLINE = "Can I actually sell this?";

export const NETWORK = "solana";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

// Tokens the autonomous loop watches from day 1 so genuine reserve history
// accumulates before demo day. Mix of deep (BONK/WIF) and thin long-tail
// (QNTS/LDR) so the log shows both green and red territory.
export const WATCHLIST: { mint: string; symbol: string }[] = [
  { mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", symbol: "BONK" },
  { mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", symbol: "WIF" },
  { mint: "BBMpZ9mse6hiG2SyWVBSgZFwNqRQSoZ8PaarMzvZpump", symbol: "QNTS" },
  { mint: "63SErNtBMa4oM2P2QFFu62YTzuNQCtxwBufH5rLHpump", symbol: "LDR" },
];

export const CHECK_INTERVAL_MS = 10 * 60 * 1000;
