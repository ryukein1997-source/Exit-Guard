import type { Metadata } from "next";
import { PRODUCT_NAME, PRODUCT_TAGLINE } from "@/lib/config";

export const metadata: Metadata = {
  title: `${PRODUCT_NAME} — ${PRODUCT_TAGLINE}`,
  description:
    "Autonomous exit-risk agent for Solana wallets. Paper value vs what you can actually sell for, re-checked on a schedule, every figure cited.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          fontFamily: "ui-sans-serif, system-ui, sans-serif",
          background: "#0b0e13",
          color: "#e6e9ee",
        }}
      >
        {children}
        <footer style={{ padding: "24px", fontSize: 12, color: "#8a93a3" }}>
          Data by{" "}
          <a href="https://www.coingecko.com" style={{ color: "#8a93a3" }}>
            CoinGecko
          </a>{" "}
          · Exit quotes cross-checked with Jupiter · Not financial advice.
        </footer>
      </body>
    </html>
  );
}
