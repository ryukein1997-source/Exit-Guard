import { NETWORK } from "./config.ts";
import type { Cited, Holding, PoolInfo, TokenInfo, WalletSnapshot } from "./types.ts";

// Provider switch (dossier architecture):
//   COINGECKO_API_KEY set  -> CoinGecko Analyst (pro-api, /api/v3/onchain/...)
//   no key                 -> GeckoTerminal free mirror (same onchain dataset
//                             and JSON:API shapes, path minus /onchain),
//                             wallet balances unavailable -> demo snapshot.
// Every fetch returns a citation {endpoint, fetchedAt, source}.

const ANALYST_BASE = "https://pro-api.coingecko.com/api/v3";
const GT_BASE = "https://api.geckoterminal.com/api/v2";

export function hasAnalystKey(): boolean {
  return Boolean(process.env.COINGECKO_API_KEY);
}

// Numbers arrive string-encoded, sometimes with 100+ digit precision.
export function num(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = typeof v === "number" ? v : Number(String(v));
  return Number.isFinite(n) ? n : null;
}

interface FetchResult {
  json: any;
  citation: Cited<null>;
}

async function fetchJson(url: string, source: Cited<null>["source"]): Promise<FetchResult> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (source === "coingecko-analyst") {
    headers["x-cg-pro-api-key"] = process.env.COINGECKO_API_KEY as string;
  }
  const res = await fetch(url, { headers, cache: "no-store" });
  if (!res.ok) {
    throw new Error(`${source} ${res.status} for ${url.split("?")[0]}`);
  }
  return {
    json: await res.json(),
    citation: {
      value: null,
      endpoint: url.replace(/x-cg-pro-api-key=[^&]+/, "x-cg-pro-api-key=REDACTED"),
      fetchedAt: new Date().toISOString(),
      source,
    },
  };
}

function onchainUrl(path: string): { url: string; source: Cited<null>["source"] } {
  if (hasAnalystKey()) {
    return { url: `${ANALYST_BASE}/onchain${path}`, source: "coingecko-analyst" };
  }
  return { url: `${GT_BASE}${path}`, source: "geckoterminal-free" };
}

function parsePool(raw: any, included: Map<string, any>): PoolInfo {
  const a = raw?.attributes ?? {};
  const dexId =
    raw?.relationships?.dex?.data?.id ??
    included.get(raw?.relationships?.dex?.data?.id)?.attributes?.name ??
    "unknown";
  return {
    address: a.address ?? "",
    name: a.name ?? "",
    dex: String(dexId).toLowerCase(),
    reserveUsd: num(a.reserve_in_usd) ?? 0,
    basePriceUsd: num(a.base_token_price_usd),
    priceChangeH1: num(a.price_change_percentage?.h1),
    priceChangeH24: num(a.price_change_percentage?.h24),
    volumeH24Usd: num(a.volume_usd?.h24),
    poolCreatedAt: a.pool_created_at ?? null,
  };
}

export async function fetchToken(
  mint: string,
): Promise<{ token: TokenInfo; citation: Cited<null> }> {
  const { url, source } = onchainUrl(
    `/networks/${NETWORK}/tokens/${mint}?include=top_pools`,
  );
  const { json, citation } = await fetchJson(url, source);
  const a = json?.data?.attributes ?? {};
  const included = new Map<string, any>(
    (json?.included ?? []).map((i: any) => [i.id, i]),
  );
  const topPoolRefs: any[] = json?.data?.relationships?.top_pools?.data ?? [];
  const topPools = topPoolRefs
    .map((ref) => included.get(ref.id))
    .filter(Boolean)
    .map((raw) => parsePool(raw, included))
    .sort((x, y) => y.reserveUsd - x.reserveUsd);

  return {
    token: {
      mint,
      symbol: a.symbol ?? mint.slice(0, 4),
      name: a.name ?? "",
      decimals: num(a.decimals),
      priceUsd: num(a.price_usd),
      totalReserveUsdOneSided: num(a.total_reserve_in_usd),
      topPools,
    },
    citation,
  };
}

export interface TopHolder {
  rank: number;
  address: string;
  label: string | null;
  amount: number | null;
  percentage: number | null;
  valueUsd: number | null;
}

// Analyst-only (verified live 2026-12-11: attributes.holders[]
// {rank,address,label,amount,percentage,value} + last_updated_at).
export async function fetchTopHolders(
  mint: string,
): Promise<{ holders: TopHolder[]; citation: Cited<null> } | null> {
  if (!hasAnalystKey()) return null;
  const url = `${ANALYST_BASE}/onchain/networks/${NETWORK}/tokens/${mint}/top_holders`;
  const { json, citation } = await fetchJson(url, "coingecko-analyst");
  const holders: TopHolder[] = (json?.data?.attributes?.holders ?? []).map(
    (h: any) => ({
      rank: num(h.rank) ?? 0,
      address: h.address ?? "",
      label: h.label ?? null,
      amount: num(h.amount),
      percentage: num(h.percentage),
      valueUsd: num(h.value),
    }),
  );
  return { holders, citation };
}

// Analyst wallet balances (verified live 2026-12-11 on an empty wallet:
// data.attributes.{total_value_usd,total_holdings,networks[],balances[]}).
// Entry-level field names still to lock against a non-empty wallet, so the
// parser accepts the documented variants defensively and never invents a
// price: unpriced holdings stay null and render "not priced".
export async function fetchWallet(address: string): Promise<WalletSnapshot> {
  if (!hasAnalystKey()) return demoWallet(address);
  const url = `${ANALYST_BASE}/onchain/wallets/${address}/balances?networks=${NETWORK}`;
  const { json, citation } = await fetchJson(url, "coingecko-analyst");
  const attrs = json?.data?.attributes ?? {};
  const holdings: Holding[] = (attrs.balances ?? []).map((b: any) => {
    const priceUsd = num(b.price_usd);
    const balance = num(b.balance ?? b.amount ?? b.quantity) ?? 0;
    return {
      mint: b.token_address ?? b.address ?? b.mint ?? "",
      symbol: b.symbol ?? b.token_symbol ?? "?",
      balance,
      priceUsd,
      paperValueUsd: num(b.value_usd) ?? (priceUsd !== null ? balance * priceUsd : null),
    };
  });
  return {
    address,
    holdings,
    totalPaperUsd: num(attrs.total_value_usd),
    citation,
    demo: false,
  };
}

// Demo mode (judge zero-setup tier): labelled recorded-style snapshot so the
// UI is explorable with zero env. Balances are illustrative; prices/reserves
// still refresh live from GeckoTerminal when a check runs.
function demoWallet(address: string): WalletSnapshot {
  const holdings: Holding[] = [
    { mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", symbol: "BONK", balance: 250_000_000, priceUsd: null, paperValueUsd: null },
    { mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", symbol: "WIF", balance: 420, priceUsd: null, paperValueUsd: null },
    { mint: "BBMpZ9mse6hiG2SyWVBSgZFwNqRQSoZ8PaarMzvZpump", symbol: "QNTS", balance: 1_850_000, priceUsd: null, paperValueUsd: null },
    { mint: "63SErNtBMa4oM2P2QFFu62YTzuNQCtxwBufH5rLHpump", symbol: "LDR", balance: 960_000, priceUsd: null, paperValueUsd: null },
  ];
  return {
    address,
    holdings,
    totalPaperUsd: null,
    citation: {
      value: null,
      endpoint: "demo-snapshot (no COINGECKO_API_KEY set)",
      fetchedAt: new Date().toISOString(),
      source: "demo-snapshot",
    },
    demo: true,
  };
}

// Jupiter lite quote — exit ground truth / arbitration at alert time.
// Keyless; v6 host is broken, never use quote-api.jup.ag.
export async function jupiterQuote(
  inputMint: string,
  outputMint: string,
  amountRaw: string,
  slippageBps = 100,
): Promise<{ outAmountRaw: string; priceImpactPct: number | null; citation: Cited<null> }> {
  const url =
    `https://lite-api.jup.ag/swap/v1/quote?inputMint=${inputMint}` +
    `&outputMint=${outputMint}&amount=${amountRaw}&slippageBps=${slippageBps}`;
  const { json, citation } = await fetchJson(url, "jupiter");
  return {
    outAmountRaw: String(json.outAmount ?? "0"),
    priceImpactPct: num(json.priceImpactPct),
    citation,
  };
}

// Analyst wallet PnL (verified live 2026-12-11: attributes.
// {total_realized_pnl_usd,total_unrealized_pnl_usd,total_tokens,
// networks[],token_stats[]}). token_stats entry fields not yet locked
// against a non-empty wallet -> defensive variants, nulls stay null.
export interface TokenPnl {
  mint: string;
  symbol: string | null;
  realizedPnlUsd: number | null;
  unrealizedPnlUsd: number | null;
  totalInvestedUsd: number | null;
  paperMultiple: number | null; // (invested + unrealized) / invested
}

export interface WalletPnl {
  totalRealizedPnlUsd: number | null;
  totalUnrealizedPnlUsd: number | null;
  tokens: TokenPnl[];
  citation: Cited<null>;
  demo: boolean;
}

export async function fetchWalletPnl(address: string): Promise<WalletPnl> {
  if (!hasAnalystKey()) {
    // Demo tier: clearly labelled illustrative cost bases so the
    // "up Nx on paper, Mx if you exit now" join is explorable with
    // zero env. Never presented as real wallet history.
    // Demo multiples only (invested stays null): the join derives the
    // exit multiple from the live paper value, so demo numbers can
    // never contradict live prices.
    const demo: Array<[string, string, number]> = [
      // mint, symbol, paperMultiple
      ["DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", "BONK", 1.3],
      ["EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", "WIF", 1.3],
      ["BBMpZ9mse6hiG2SyWVBSgZFwNqRQSoZ8PaarMzvZpump", "QNTS", 3.1],
      ["63SErNtBMa4oM2P2QFFu62YTzuNQCtxwBufH5rLHpump", "LDR", 1.8],
    ];
    return {
      totalRealizedPnlUsd: null,
      totalUnrealizedPnlUsd: null,
      tokens: demo.map(([mint, symbol, paperMultiple]) => ({
        mint,
        symbol,
        realizedPnlUsd: null,
        unrealizedPnlUsd: null,
        totalInvestedUsd: null,
        paperMultiple,
      })),
      citation: {
        value: null,
        endpoint: "demo-snapshot (no COINGECKO_API_KEY set)",
        fetchedAt: new Date().toISOString(),
        source: "demo-snapshot",
      },
      demo: true,
    };
  }
  const url = `${ANALYST_BASE}/onchain/wallets/${address}/pnl?networks=${NETWORK}`;
  const { json, citation } = await fetchJson(url, "coingecko-analyst");
  const attrs = json?.data?.attributes ?? {};
  const tokens: TokenPnl[] = (attrs.token_stats ?? []).map((t: any) => {
    const invested = num(
      t.total_invested_usd ?? t.invested_usd ?? t.cost_basis_usd ?? t.total_buy_usd,
    );
    const unrealized = num(t.unrealized_pnl_usd ?? t.unrealized_pnl);
    return {
      mint: t.token_address ?? t.address ?? t.mint ?? "",
      symbol: t.symbol ?? t.token_symbol ?? null,
      realizedPnlUsd: num(t.realized_pnl_usd ?? t.realized_pnl),
      unrealizedPnlUsd: unrealized,
      totalInvestedUsd: invested,
      paperMultiple:
        invested !== null && invested > 0 && unrealized !== null
          ? (invested + unrealized) / invested
          : null,
    };
  });
  return {
    totalRealizedPnlUsd: num(attrs.total_realized_pnl_usd),
    totalUnrealizedPnlUsd: num(attrs.total_unrealized_pnl_usd),
    tokens,
    citation,
    demo: false,
  };
}

// Jupiter Swap V2 order (api.jup.ag/swap/v2/order). Keyless verified live
// 2026-12-13 (200, unsigned v0 tx returned); JUPITER_API_KEY optional env
// raises rate limit. Server only ever handles unsigned tx bytes + pubkeys.
export interface JupiterOrder {
  transaction: string | null; // base64 unsigned v0 tx (null in quote-only)
  requestId: string | null;
  outAmountRaw: string;
  otherAmountThresholdRaw: string | null;
  priceImpactPct: number | null;
  citation: Cited<null>;
}

export async function jupiterOrder(params: {
  inputMint: string;
  outputMint: string;
  amountRaw: string;
  taker?: string;
  slippageBps?: number;
}): Promise<JupiterOrder> {
  const q = new URLSearchParams({
    inputMint: params.inputMint,
    outputMint: params.outputMint,
    amount: params.amountRaw,
    slippageBps: String(params.slippageBps ?? 300),
  });
  if (params.taker) q.set("taker", params.taker);
  const url = `https://api.jup.ag/swap/v2/order?${q.toString()}`;
  const headers: Record<string, string> = { accept: "application/json" };
  if (process.env.JUPITER_API_KEY) {
    headers["x-api-key"] = process.env.JUPITER_API_KEY;
  }
  const res = await fetch(url, { headers, cache: "no-store" });
  if (!res.ok) {
    throw new Error(`jupiter order ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  const json: any = await res.json();
  if (json.errorMessage || json.error) {
    // Jupiter simulates the taker's balance: insufficient funds / no route
    // arrive as 200 + empty transaction + errorMessage. Surface it verbatim.
    throw new Error(String(json.errorMessage ?? json.error));
  }
  return {
    transaction: json.transaction || null,
    requestId: json.requestId ?? null,
    outAmountRaw: String(json.outAmount ?? "0"),
    otherAmountThresholdRaw: json.otherAmountThreshold
      ? String(json.otherAmountThreshold)
      : null,
    priceImpactPct: num(json.priceImpactPct),
    citation: {
      value: null,
      endpoint: url.split("?")[0],
      fetchedAt: new Date().toISOString(),
      source: "jupiter",
    },
  };
}

// Managed landing for a signed tx (Jupiter /execute). Returns signature.
export async function jupiterExecute(
  signedTransaction: string,
  requestId: string,
): Promise<{ status: string; signature: string | null; code: number | null }> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (process.env.JUPITER_API_KEY) {
    headers["x-api-key"] = process.env.JUPITER_API_KEY;
  }
  const res = await fetch("https://api.jup.ag/swap/v2/execute", {
    method: "POST",
    headers,
    body: JSON.stringify({ signedTransaction, requestId }),
    cache: "no-store",
  });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`jupiter execute ${res.status}: ${JSON.stringify(json).slice(0, 200)}`);
  }
  return {
    status: json.status ?? "unknown",
    signature: json.signature ?? null,
    code: num(json.code),
  };
}

// Live token balance via Solana RPC — the Action POST sizes the exit from
// the signer's actual balance, never from a client-supplied amount.
export async function rpcTokenBalanceRaw(
  owner: string,
  mint: string,
): Promise<{ amountRaw: string; decimals: number } | null> {
  const rpcUrl = process.env.SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com";
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getTokenAccountsByOwner",
      params: [owner, { mint }, { encoding: "jsonParsed" }],
    }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`solana rpc ${res.status}`);
  const json: any = await res.json();
  const accounts: any[] = json?.result?.value ?? [];
  if (!accounts.length) return null;
  let total = 0n;
  let decimals = 0;
  for (const a of accounts) {
    const info = a?.account?.data?.parsed?.info?.tokenAmount;
    if (info?.amount) total += BigInt(info.amount);
    if (typeof info?.decimals === "number") decimals = info.decimals;
  }
  return { amountRaw: total.toString(), decimals };
}
