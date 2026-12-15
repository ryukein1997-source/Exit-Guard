import { alertsForMint } from "@/lib/alerts";
import { fetchToken, fetchTopHolders } from "@/lib/coingecko";
import { PRODUCT_NAME } from "@/lib/config";
import { reserveHistory } from "@/lib/db";
import { estimateExit } from "@/lib/exit-model";
import ExitButton from "../../exit-button";

// Position autopsy: one token, full evidence. Paper vs exit-adjusted at
// reference sizes, reserve history charted from the agent's own sampled
// rows (no endpoint sells this), holder concentration, alert ledger,
// and the signable exit. Every figure cited.

export const dynamic = "force-dynamic";

const usd = (n: number | null | undefined) =>
  n === null || n === undefined
    ? "—"
    : n.toLocaleString("en-US", {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: n < 10 ? 2 : 0,
      });

function ReserveChart({ points }: { points: { t: string; v: number }[] }) {
  if (points.length < 2) {
    return <p style={{ color: "#8a93a3" }}>Not enough sampled history yet — the agent is still accumulating it.</p>;
  }
  const W = 860;
  const H = 220;
  const pad = 8;
  const values = points.map((p) => p.v);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const x = (i: number) => pad + (i / (points.length - 1)) * (W - 2 * pad);
  const y = (v: number) => H - pad - ((v - min) / span) * (H - 2 * pad);
  const line = points.map((p, i) => `${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const area = `${pad},${H - pad} ${line} ${W - pad},${H - pad}`;
  return (
    <figure style={{ margin: 0 }}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", background: "#12161f", borderRadius: 12, border: "1px solid #1e2531" }}>
        <polygon points={area} fill="rgba(245,166,35,0.15)" />
        <polyline points={line} fill="none" stroke="#f5a623" strokeWidth="2" />
        <circle cx={x(points.length - 1)} cy={y(points[points.length - 1].v)} r="4" fill="#e5484d" />
      </svg>
      <figcaption style={{ color: "#8a93a3", fontSize: 12, marginTop: 6 }}>
        Top-pool reserve, {points.length} agent samples · {points[0].t} →{" "}
        {points[points.length - 1].t} · peak {usd(max)} · latest{" "}
        {usd(points[points.length - 1].v)} (
        {(((points[points.length - 1].v - max) / max) * 100).toFixed(1)}% vs peak)
      </figcaption>
    </figure>
  );
}

export default async function TokenAutopsy({
  params,
  searchParams,
}: {
  params: Promise<{ mint: string }>;
  searchParams: Promise<{ wallet?: string; balance?: string }>;
}) {
  const { mint } = await params;
  const { wallet, balance } = await searchParams;

  let token = null;
  let citation = null;
  let fetchError: string | null = null;
  try {
    const r = await fetchToken(mint);
    token = r.token;
    citation = r.citation;
  } catch (e) {
    fetchError = "Live token data is unavailable from the provider for this mint right now. Sampled history and alerts below still apply.";
  }
  const holders = await fetchTopHolders(mint).catch(() => null);
  const history = (await reserveHistory(mint, 500).catch(() => [])).reverse();
  const points = history
    .filter((r: any) => typeof r.top_pool_reserve_usd === "number" && r.top_pool_reserve_usd > 0)
    .map((r: any) => ({ t: r.fetched_at, v: r.top_pool_reserve_usd }));
  const alerts = await alertsForMint(mint, 10).catch(() => []);
  const symbol = token?.symbol ?? mint.slice(0, 4);
  const top = token?.topPools[0];
  const balanceNum = balance ? Number(balance) : null;
  const paperUsd =
    balanceNum !== null && token?.priceUsd ? balanceNum * token.priceUsd : null;
  const sizes = paperUsd ? [paperUsd] : [100, 1000, 5000];
  const top10 = holders
    ? holders.holders.slice(0, 10).reduce((s, h) => s + (h.percentage ?? 0), 0)
    : null;

  return (
    <main style={{ maxWidth: 920, margin: "0 auto", padding: "40px 20px" }}>
      <p style={{ margin: 0 }}>
        <a href="/" style={{ color: "#7cc7ff" }}>← {PRODUCT_NAME}</a>
      </p>
      <h1 style={{ fontSize: 30, margin: "8px 0 4px" }}>
        {symbol} — position autopsy
      </h1>
      <p style={{ color: "#8a93a3", fontFamily: "ui-monospace, monospace", fontSize: 12, marginTop: 0 }}>
        {mint}
      </p>
      {fetchError && <p style={{ color: "#e5484d" }}>Live fetch failed: {fetchError}. Showing sampled history below.</p>}

      <section style={{ marginTop: 24 }}>
        <h2 style={{ fontSize: 19 }}>Reserve history (agent-sampled)</h2>
        <ReserveChart points={points} />
      </section>

      {token && (
        <section style={{ marginTop: 28 }}>
          <h2 style={{ fontSize: 19 }}>Paper vs exit-adjusted</h2>
          <p style={{ color: "#aab3c0" }}>
            Price {token.priceUsd ? `$${token.priceUsd.toPrecision(4)}` : "—"} ·
            top pool {top ? `${usd(top.reserveUsd)} on ${top.dex}` : "none found"} ·
            total reserve (one-sided, all pools) {usd(token.totalReserveUsdOneSided)}
          </p>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
            <thead>
              <tr style={{ textAlign: "left", color: "#8a93a3" }}>
                <th style={th}>Sell size (paper)</th>
                <th style={th}>Exit proceeds (band)</th>
                <th style={th}>Haircut</th>
                <th style={th}>Risk</th>
              </tr>
            </thead>
            <tbody>
              {sizes.map((s) => {
                const est = estimateExit(s, token);
                return (
                  <tr key={s} style={{ borderTop: "1px solid #1e2531" }}>
                    <td style={td}>{usd(s)}{paperUsd ? " (your position)" : ""}</td>
                    <td style={td}>
                      {est ? `${usd(est.proceedsMidUsd)} (${usd(est.proceedsLoUsd)}–${usd(est.proceedsHiUsd)})` : "no pool"}
                    </td>
                    <td style={td}>{est ? `${est.haircutMidPct.toFixed(2)}%` : "—"}</td>
                    <td style={td}>{est?.light ?? "unknown"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {citation && (
            <p style={{ color: "#8a93a3", fontSize: 12 }}>
              Source: {citation.endpoint} · fetched {citation.fetchedAt} · {citation.source}
            </p>
          )}
        </section>
      )}

      <section style={{ marginTop: 28 }}>
        <h2 style={{ fontSize: 19 }}>Holder concentration</h2>
        {holders ? (
          <>
            <p style={{ color: "#aab3c0" }}>
              Top 10 holders control {top10?.toFixed(1)}% of supply.
            </p>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <tbody>
                {holders.holders.slice(0, 10).map((h) => (
                  <tr key={h.rank} style={{ borderTop: "1px solid #1e2531" }}>
                    <td style={td}>#{h.rank}</td>
                    <td style={{ ...td, fontFamily: "ui-monospace, monospace" }}>
                      {h.label ?? `${h.address.slice(0, 6)}…${h.address.slice(-4)}`}
                    </td>
                    <td style={td}>{h.percentage?.toFixed(2)}%</td>
                    <td style={td}>{usd(h.valueUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p style={{ color: "#8a93a3", fontSize: 12 }}>
              Source: {holders.citation.endpoint} · fetched {holders.citation.fetchedAt}
            </p>
          </>
        ) : (
          <p style={{ color: "#aab3c0" }}>
            Top-holder data needs the CoinGecko Analyst key (not configured in
            this environment) — shown as unavailable, never estimated.
          </p>
        )}
      </section>

      <section style={{ marginTop: 28 }}>
        <h2 style={{ fontSize: 19 }}>Agent alerts for {symbol}</h2>
        {alerts.length === 0 ? (
          <p style={{ color: "#aab3c0" }}>No alerts fired for this token yet.</p>
        ) : (
          alerts.map((a: any) => (
            <div
              key={a.id}
              style={{
                background: "#12161f",
                border: `1px solid ${a.severity === "red" ? "#e5484d" : "#f5a623"}`,
                borderRadius: 10, padding: 12, marginBottom: 10,
              }}
            >
              <strong style={{ color: a.severity === "red" ? "#e5484d" : "#f5a623" }}>
                {a.severity.toUpperCase()} · {a.kind}
              </strong>{" "}
              <span style={{ color: "#8a93a3", fontSize: 12 }}>{a.created_at}</span>
              <p style={{ margin: "6px 0 0" }}>{a.message}</p>
            </div>
          ))
        )}
      </section>

      <section style={{ marginTop: 28 }}>
        <h2 style={{ fontSize: 19 }}>Exit now</h2>
        <p style={{ color: "#aab3c0" }}>
          Sized from your live balance at signing time, routed by Jupiter Swap
          V2. You sign in your own wallet — the server never holds keys.
        </p>
        <ExitButton mint={mint} symbol={symbol} account={wallet} />
      </section>
    </main>
  );
}

const th: React.CSSProperties = { padding: "8px 10px", fontWeight: 600 };
const td: React.CSSProperties = { padding: "10px" };
