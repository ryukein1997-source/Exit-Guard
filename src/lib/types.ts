// Every figure the agent shows or stores carries its citation.
export interface Cited<T> {
  value: T;
  endpoint: string;
  fetchedAt: string; // ISO 8601 UTC
  source: "coingecko-analyst" | "geckoterminal-free" | "jupiter" | "demo-snapshot";
}

export interface PoolInfo {
  address: string;
  name: string;
  dex: string;
  reserveUsd: number; // both-sides reserve
  basePriceUsd: number | null;
  priceChangeH1: number | null;
  priceChangeH24: number | null;
  volumeH24Usd: number | null;
  poolCreatedAt: string | null;
}

export interface TokenInfo {
  mint: string;
  symbol: string;
  name: string;
  decimals: number | null;
  priceUsd: number | null;
  // WARNING: total_reserve_in_usd is ONE-SIDED (token side only, all pools).
  // Pool reserve_in_usd is both-sides. Confusing them = 2x haircut error.
  totalReserveUsdOneSided: number | null;
  topPools: PoolInfo[];
}

export interface Holding {
  mint: string;
  symbol: string;
  balance: number; // human units
  priceUsd: number | null;
  paperValueUsd: number | null;
}

export interface WalletSnapshot {
  address: string;
  holdings: Holding[];
  totalPaperUsd: number | null;
  citation: Cited<null>;
  demo: boolean;
}

export type TrafficLight = "green" | "amber" | "red" | "unknown";

export interface ExitEstimate {
  paperUsd: number;
  proceedsMidUsd: number;
  proceedsLoUsd: number;
  proceedsHiUsd: number;
  haircutMidPct: number;
  haircutLoPct: number; // best case
  haircutHiPct: number; // worst case (floor pool)
  reserveTopPoolUsd: number;
  reserveMidUsd: number;
  light: TrafficLight;
  components: {
    slippageAtSizePct: number;
    feePct: number;
    note: string;
  };
}
