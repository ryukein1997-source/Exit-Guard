import { USDC_MINT } from "./config.ts";
import { jupiterOrder, rpcTokenBalanceRaw } from "./coingecko.ts";

// One builder, two envelopes (research/integration.md §1.5): the public
// Solana Action POST returns the strict spec shape; our own UI calls
// /api/exit/quote which also returns requestId for managed landing.
// The server never holds keys — it sizes from the signer's live on-chain
// balance and returns an unsigned Jupiter v0 transaction to sign.

export class ExitError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export interface BuiltExit {
  transaction: string;
  requestId: string | null;
  amountRaw: string;
  outAmountRaw: string;
  minOutRaw: string | null;
  priceImpactPct: number | null;
  message: string;
}

export async function buildExitTransaction(params: {
  account: string;
  mint: string;
  pct: number; // 1..100
  slippageBps?: number;
  // In-app flow already knows the holding from /api/check; when RPC is
  // unreachable the UI may pass the raw amount it displayed. The public
  // Action route never accepts this — it always reads live balance.
  amountRawOverride?: string;
}): Promise<BuiltExit> {
  const { account, mint } = params;
  if (!BASE58_RE.test(account)) throw new ExitError("Invalid account pubkey.");
  if (!BASE58_RE.test(mint)) throw new ExitError("Invalid token mint.");
  const pct = Math.min(100, Math.max(1, Math.round(params.pct)));
  const slippageBps = Math.min(
    2000,
    Math.max(50, Math.round(params.slippageBps ?? 300)),
  );

  let amountRaw: string;
  if (params.amountRawOverride && /^\d+$/.test(params.amountRawOverride)) {
    amountRaw = (
      (BigInt(params.amountRawOverride) * BigInt(pct)) /
      100n
    ).toString();
  } else {
    let balance: { amountRaw: string; decimals: number } | null;
    try {
      balance = await rpcTokenBalanceRaw(account, mint);
    } catch {
      throw new ExitError(
        "Could not read your token balance from Solana RPC right now. Retry in a moment.",
        502,
      );
    }
    if (!balance || BigInt(balance.amountRaw) === 0n) {
      throw new ExitError("No balance of this token in the signing wallet.");
    }
    amountRaw = ((BigInt(balance.amountRaw) * BigInt(pct)) / 100n).toString();
  }
  if (BigInt(amountRaw) === 0n) {
    throw new ExitError("Exit amount rounds to zero.");
  }

  let order;
  try {
    order = await jupiterOrder({
      inputMint: mint,
      outputMint: USDC_MINT,
      amountRaw,
      taker: account,
      slippageBps,
    });
  } catch (e) {
    throw new ExitError(
      `No Jupiter route for this exit right now (${e instanceof Error ? e.message : String(e)}). ` +
        `An unroutable token is itself a red exit-risk finding.`,
      502,
    );
  }
  if (!order.transaction) {
    throw new ExitError("Jupiter returned no transaction for this exit.", 502);
  }

  const outUsdc = Number(order.outAmountRaw) / 1e6;
  const minUsdc = order.otherAmountThresholdRaw
    ? Number(order.otherAmountThresholdRaw) / 1e6
    : null;
  return {
    transaction: order.transaction,
    requestId: order.requestId,
    amountRaw,
    outAmountRaw: order.outAmountRaw,
    minOutRaw: order.otherAmountThresholdRaw,
    priceImpactPct: order.priceImpactPct,
    message:
      `Exit ${pct}% → ≈ $${outUsdc.toFixed(2)} USDC` +
      (minUsdc !== null ? ` (min $${minUsdc.toFixed(2)} after ${(slippageBps / 100).toFixed(1)}% slippage)` : "") +
      `. Quote by Jupiter Swap V2, risk data by CoinGecko API.`,
  };
}
