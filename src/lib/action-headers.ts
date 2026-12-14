// Solana Actions wire contract headers (research/integration.md §1.1).
export const ACTION_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Accept-Action-Version, X-Accept-Blockchain-Ids",
  "Access-Control-Expose-Headers": "X-Action-Version, X-Blockchain-Ids",
  "X-Action-Version": "2.4.2",
  "X-Blockchain-Ids": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
};

export function actionsJsonBody() {
  return {
    rules: [
      { pathPattern: "/exit/**", apiPath: "/api/actions/exit/**" },
      { pathPattern: "/api/actions/**", apiPath: "/api/actions/**" },
    ],
  };
}
