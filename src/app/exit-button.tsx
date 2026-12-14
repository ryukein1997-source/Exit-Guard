"use client";

import { useState } from "react";

// In-app exit signing. Primary: Wallet Standard discovery (Phantom,
// Solflare, Backpack, … register themselves via window events — no
// per-wallet code, no dependency). Fallback: injected Phantom provider.
// Flow: our API builds the unsigned Jupiter tx -> wallet signs locally ->
// signed bytes relayed to Jupiter managed landing. Keys never leave the
// wallet; the server only sees pubkeys and tx bytes.

interface WsAccount {
  address: string;
  chains: readonly string[];
}
interface WsWallet {
  name: string;
  chains: readonly string[];
  accounts: readonly WsAccount[];
  features: Record<string, any>;
}

function discoverWallets(): Promise<WsWallet[]> {
  return new Promise((resolve) => {
    const wallets: WsWallet[] = [];
    const api = {
      register: (...ws: WsWallet[]) => {
        wallets.push(...ws);
        return () => {};
      },
    };
    const onRegister = (event: any) => {
      try {
        event.detail?.(api);
      } catch {
        /* ignore misbehaving wallet */
      }
    };
    window.addEventListener("wallet-standard:register-wallet", onRegister);
    window.dispatchEvent(
      new CustomEvent("wallet-standard:app-ready", { detail: api }),
    );
    setTimeout(() => {
      window.removeEventListener("wallet-standard:register-wallet", onRegister);
      resolve(
        wallets.filter((w) =>
          w.chains?.some((c) => String(c).startsWith("solana:")),
        ),
      );
    }, 350);
  });
}

const b64ToBytes = (b64: string) =>
  Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const bytesToB64 = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes));

export default function ExitButton({
  mint,
  symbol,
  account,
  amountRaw,
}: {
  mint: string;
  symbol: string;
  account?: string;
  amountRaw?: string;
}) {
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(100);

  async function run() {
    setBusy(true);
    setStatus("Finding wallet…");
    try {
      const wallets = await discoverWallets();

      let signerAddress = account ?? "";
      let sign: ((txB64: string) => Promise<string>) | null = null;

      // Phantom/Solflare/Backpack all register via Wallet Standard.
      const ws = wallets.find((w) => w.features["solana:signTransaction"]);
      if (ws) {
        setStatus(`Connecting ${ws.name}…`);
        const { accounts } = await ws.features["standard:connect"].connect();
        const acct: WsAccount | undefined =
          accounts.find((a: WsAccount) =>
            a.chains.some((c) => String(c).startsWith("solana:")),
          ) ?? accounts[0];
        if (!acct) throw new Error("Wallet returned no Solana account.");
        signerAddress = acct.address;
        sign = async (txB64: string) => {
          const [result] = await ws.features[
            "solana:signTransaction"
          ].signTransaction({
            account: acct,
            transaction: b64ToBytes(txB64),
            chain: "solana:mainnet",
          });
          return bytesToB64(new Uint8Array(result.signedTransaction));
        };
      } else {
        throw new Error(
          "No Solana wallet found in this browser. Use the Blink/QR exit link, or install Phantom/Solflare.",
        );
      }

      setStatus("Building exit transaction (Jupiter)…");
      const quoteRes = await fetch("/api/exit/quote", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          account: signerAddress,
          mint,
          pct,
          amountRaw: account && signerAddress === account ? amountRaw : undefined,
        }),
      });
      const quote = await quoteRes.json();
      if (!quoteRes.ok) throw new Error(quote.error ?? "Quote failed.");

      setStatus(`${quote.message} Sign in your wallet…`);
      const signed = await sign!(quote.transaction);

      setStatus("Landing transaction via Jupiter…");
      const execRes = await fetch("/api/exit/execute", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          signedTransaction: signed,
          requestId: quote.requestId,
        }),
      });
      const exec = await execRes.json();
      if (!execRes.ok) throw new Error(exec.error ?? "Execute failed.");
      setStatus(
        exec.signature
          ? `Exit landed: ${exec.signature} (${exec.explorerUrl})`
          : `Execute status: ${exec.status}`,
      );
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const blinkUrl =
    typeof window !== "undefined"
      ? `https://dial.to/?action=${encodeURIComponent(
          `solana-action:${window.location.origin}/api/actions/exit?mint=${mint}&pct=${pct}`,
        )}`
      : "#";

  return (
    <div style={{ marginTop: 8 }}>
      <label style={{ fontSize: 13, color: "#aab3c0", marginRight: 8 }}>
        Exit{" "}
        <select
          value={pct}
          onChange={(e) => setPct(Number(e.target.value))}
          style={{
            background: "#12161f", color: "#e6e9ee",
            border: "1px solid #2a3140", borderRadius: 6, padding: "4px 6px",
          }}
        >
          <option value={100}>100%</option>
          <option value={50}>50%</option>
          <option value={25}>25%</option>
        </select>{" "}
        of {symbol} → USDC
      </label>
      <button
        onClick={run}
        disabled={busy}
        style={{
          padding: "8px 16px", borderRadius: 8, border: "none",
          background: "#e5484d", color: "#fff", fontWeight: 700,
          cursor: busy ? "wait" : "pointer",
        }}
      >
        {busy ? "Working…" : "Sign exit in wallet"}
      </button>{" "}
      <a href={blinkUrl} target="_blank" rel="noreferrer" style={{ color: "#7cc7ff", fontSize: 13 }}>
        or open Blink (dial.to)
      </a>
      {status && (
        <p style={{ fontSize: 13, color: "#aab3c0", margin: "8px 0 0", wordBreak: "break-all" }}>
          {status}
        </p>
      )}
    </div>
  );
}
