import type { ExitDeps } from "./exit";

const rpcUrl =
  process.env.LAST_BID_MAINNET_RPC_URL ||
  process.env.MAINNET_RPC_URL ||
  "https://api.mainnet-beta.solana.com";
export const exitDeps: ExitDeps = {
  rpc: async (method, params) => {
    const r = await fetch(rpcUrl, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(9000),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const body = await r.json().catch(() => null);
    if (!r.ok || !body || !("result" in body))
      throw Error("Solana RPC unavailable.");
    return body.result;
  },
  fetchJson: async (url, extra) => {
    const r = await fetch(url, {
      headers: extra,
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(9000),
    });
    return { status: r.status, payload: await r.json().catch(() => null) };
  },
  now: () => new Date().toISOString(),
  jupiterHeaders: process.env.JUPITER_API_KEY
    ? { "x-api-key": process.env.JUPITER_API_KEY }
    : {},
  coingeckoHeaders: process.env.COINGECKO_API_KEY
    ? { "x-cg-pro-api-key": process.env.COINGECKO_API_KEY }
    : {},
};
