"use client";

import { useEffect, useState } from "react";
import { PRODUCT_NAME, PRODUCT_TAGLINE } from "@/lib/config";

const usd = (n: number | null | undefined) =>
  n === null || n === undefined
    ? "—"
    : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: n < 10 ? 2 : 0 });

const LIGHT_COLOR: Record<string, string> = {
  green: "#2fbf71",
  amber: "#f5a623",
  red: "#e5484d",
  unknown: "#8a93a3",
};

export default function Home() {
  const [wallet, setWallet] = useState("");
  const [data, setData] = useState<any>(null);
  const [evidence, setEvidence] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/evidence").then((r) => r.json()).then(setEvidence).catch(() => {});
  }, []);

  async function check() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/check?wallet=${encodeURIComponent(wallet.trim())}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? res.statusText);
      setData(json);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{ maxWidth: 920, margin: "0 auto", padding: "40px 20px" }}>
      <h1 style={{ fontSize: 34, margin: "0 0 4px" }}>{PRODUCT_NAME}</h1>
      <p style={{ color: "#aab3c0", marginTop: 0 }}>
        {PRODUCT_TAGLINE} Paste a Solana wallet. We compare what your holdings
        are worth on paper with what a sell would actually return — then keep
        re-checking on a schedule so a draining pool never surprises you.
      </p>

      <div style={{ display: "flex", gap: 8, margin: "20px 0" }}>
        <input
          value={wallet}
          onChange={(e) => setWallet(e.target.value)}
          placeholder="Solana wallet address"
          style={{
            flex: 1, padding: "12px 14px", borderRadius: 10,
            border: "1px solid #2a3140", background: "#12161f", color: "#e6e9ee",
            fontFamily: "ui-monospace, monospace", fontSize: 14,
          }}
        />
        <button
          onClick={check}
          disabled={busy || wallet.trim().length < 32}
          style={{
            padding: "12px 20px", borderRadius: 10, border: "none",
            background: "#2fbf71", color: "#06210f", fontWeight: 700,
            cursor: busy ? "wait" : "pointer",
          }}
        >
          {busy ? "Checking…" : "Check exit risk"}
        </button>
      </div>
      {error && <p style={{ color: "#e5484d" }}>{error}</p>}

      {data && (
        <section>
          {data.demo && (
            <p style={{ background: "#2a2113", border: "1px solid #f5a623", borderRadius: 10, padding: 12 }}>
              Demo mode: no CoinGecko API key configured, so balances are a
              labelled snapshot. Prices and pool reserves below are live.
            </p>
          )}
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", margin: "16px 0" }}>
            <div style={card}>
              <div style={label}>Paper value</div>
              <div style={big}>{usd(data.totalPaperUsd)}</div>
            </div>
            <div style={card}>
              <div style={label}>Exit-adjusted value</div>
              <div style={big}>{usd(data.totalExitAdjustedUsd)}</div>
            </div>
            <div style={card}>
              <div style={label}>The gap (cost of selling now)</div>
              <div style={{ ...big, color: data.gapUsd > 0 ? "#f5a623" : "#2fbf71" }}>
                {usd(data.gapUsd)}
              </div>
            </div>
          </div>

          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
            <thead>
              <tr style={{ textAlign: "left", color: "#8a93a3" }}>
                <th style={th}>Token</th>
                <th style={th}>Paper</th>
                <th style={th}>Exit-adjusted (band)</th>
                <th style={th}>Haircut</th>
                <th style={th}>Top pool reserve</th>
                <th style={th}>Risk</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r: any) => (
                <tr key={r.mint} style={{ borderTop: "1px solid #1e2531" }}>
                  <td style={td}>
                    <a
                      href={`/token/${r.mint}?wallet=${encodeURIComponent(data.wallet)}&balance=${r.balance}`}
                      style={{ color: "#e6e9ee", textDecoration: "none" }}
                    >
                      <strong>{r.symbol}</strong>{" "}
                      <span style={{ color: "#7cc7ff", fontSize: 12 }}>autopsy →</span>
                    </a>
                    <div style={{ color: "#8a93a3", fontSize: 11, fontFamily: "ui-monospace, monospace" }}>
                      {r.mint.slice(0, 6)}…{r.mint.slice(-4)}
                    </div>
                    {r.pnl?.paperMultiple && (
                      <div style={{ color: "#aab3c0", fontSize: 12, marginTop: 2 }}>
                        up {r.pnl.paperMultiple.toFixed(1)}× on paper
                        {r.pnl.exitMultiple
                          ? `, ${r.pnl.exitMultiple.toFixed(1)}× if you exit now`
                          : ""}
                        {data.pnl?.demo ? " (demo cost basis)" : ""}
                      </div>
                    )}
                  </td>
                  <td style={td}>{usd(r.paperUsd)}</td>
                  <td style={td}>
                    {r.estimate
                      ? `${usd(r.estimate.proceedsMidUsd)} (${usd(r.estimate.proceedsLoUsd)}–${usd(r.estimate.proceedsHiUsd)})`
                      : "not priced"}
                  </td>
                  <td style={td}>
                    {r.estimate ? `${r.estimate.haircutMidPct.toFixed(2)}%` : "—"}
                  </td>
                  <td style={td}>
                    {r.topPool ? `${usd(r.topPool.reserveUsd)} · ${r.topPool.dex}` : "—"}
                  </td>
                  <td style={td}>
                    <span
                      style={{
                        display: "inline-block", width: 10, height: 10,
                        borderRadius: "50%", marginRight: 6,
                        background: LIGHT_COLOR[r.estimate?.light ?? "unknown"],
                      }}
                    />
                    {r.estimate?.light ?? "unknown"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p style={{ color: "#8a93a3", fontSize: 12 }}>
            Source: {data.walletCitation.endpoint} · fetched{" "}
            {data.walletCitation.fetchedAt}. Haircut = 1 − exit proceeds /
            paper value, constant-product band validated against Jupiter
            quotes (mean error 0.7–1.6% at retail size, conservative).
          </p>
        </section>
      )}

      {evidence?.alerts?.length > 0 && (
        <section style={{ marginTop: 40 }}>
          <h2 style={{ fontSize: 20 }}>Agent alerts</h2>
          <p style={{ color: "#aab3c0" }}>
            Fired by policy over the agent's own sampled history — reserve
            drain, holder moves, haircut drift. Each alert carries the
            evidence rows behind it and a signable exit.
          </p>
          {evidence.alerts.map((a: any) => (
            <div
              key={a.id}
              style={{
                background: "#12161f",
                border: `1px solid ${a.severity === "red" ? "#e5484d" : "#f5a623"}`,
                borderRadius: 10, padding: 12, marginBottom: 10,
              }}
            >
              <strong style={{ color: a.severity === "red" ? "#e5484d" : "#f5a623" }}>
                {a.severity.toUpperCase()} · {a.kind} · {a.symbol}
              </strong>{" "}
              <span style={{ color: "#8a93a3", fontSize: 12 }}>{a.created_at}</span>
              <p style={{ margin: "6px 0" }}>{a.message}</p>
              <a href={`/token/${a.mint}`} style={{ color: "#7cc7ff", fontSize: 13 }}>
                Position autopsy →
              </a>
            </div>
          ))}
        </section>
      )}

      <section style={{ marginTop: 40 }}>
        <h2 style={{ fontSize: 20 }}>Agent ledger</h2>
        <p style={{ color: "#aab3c0" }}>
          The agent re-checks watched pools on a schedule and appends cited
          evidence rows — reserve history no endpoint sells, sampled by the
          agent itself.{" "}
          {evidence ? `${evidence.totalRows} rows so far.` : ""}
        </p>
        {evidence?.rows?.length > 0 && (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "left", color: "#8a93a3" }}>
                <th style={th}>Fetched (UTC)</th>
                <th style={th}>Token</th>
                <th style={th}>Price</th>
                <th style={th}>Top pool reserve</th>
                <th style={th}>Source</th>
              </tr>
            </thead>
            <tbody>
              {evidence.rows.slice(0, 12).map((r: any) => (
                <tr key={r.id} style={{ borderTop: "1px solid #1e2531" }}>
                  <td style={td}>{r.fetched_at}</td>
                  <td style={td}>{r.symbol}</td>
                  <td style={td}>{r.price_usd ? `$${Number(r.price_usd).toPrecision(4)}` : "—"}</td>
                  <td style={td}>{usd(r.top_pool_reserve_usd)}</td>
                  <td style={td}>{r.source}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}

const card: React.CSSProperties = {
  flex: "1 1 200px", background: "#12161f", border: "1px solid #1e2531",
  borderRadius: 12, padding: 16,
};
const label: React.CSSProperties = { color: "#8a93a3", fontSize: 12, textTransform: "uppercase", letterSpacing: 0.6 };
const big: React.CSSProperties = { fontSize: 26, fontWeight: 700, marginTop: 4 };
const th: React.CSSProperties = { padding: "8px 10px", fontWeight: 600 };
const td: React.CSSProperties = { padding: "10px" };
