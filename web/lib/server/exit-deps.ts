import type { ExitDeps } from "./exit";
import { upstreamBudget } from "./upstream-budget.ts";

const rpcUrl =
  process.env.LAST_BID_MAINNET_RPC_URL ||
  process.env.MAINNET_RPC_URL ||
  "https://api.mainnet-beta.solana.com";
export function exitDepsForSignal(deadline?: AbortSignal, lane: "preview" | "sale" = "preview"): ExitDeps {
  const admit = upstreamBudget("mainnet-beta", lane);
  const requestSignal = () => {
    const timeout = AbortSignal.timeout(9000);
    return deadline ? AbortSignal.any([deadline, timeout]) : timeout;
  };
  return {
    rpc: async (method, params) => {
      const signal = requestSignal();
      if (!await admit("rpc", signal, rpcUrl)) throw Error("Solana RPC is busy. Try again shortly.");
      const r = await fetch(rpcUrl, {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const body = await r.json().catch(() => null);
      if (!r.ok || !body || typeof body !== "object" || !("result" in body))
        throw Error("Solana RPC unavailable.");
      return body.result;
    },
    fetchJson: async (url, extra) => {
      const signal = requestSignal();
      if (new URL(url).origin === "https://api.jup.ag" && !await admit("jupiter", signal, url))
        throw Error("Jupiter is busy. Try again shortly.");
      const r = await fetch(url, {
        headers: extra,
        redirect: "error",
        cache: "no-store",
        signal,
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
}

export const exitDeps = exitDepsForSignal();
