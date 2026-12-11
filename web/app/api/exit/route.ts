import { exitOrder, exitReceipt } from "../../../lib/server/exit";
import type { ExitDeps } from "../../../lib/server/exit";
import { allowance } from "../../../lib/server/devnet";
import { boundedBody, unavailable } from "../../../lib/server/market";
import {
  archiveEvidence,
  hasDurableEvidence,
} from "../../../lib/server/evidence-store";
export const runtime = "nodejs";
export const maxDuration = 30;
const headers = { "cache-control": "no-store" };
const rpcUrl =
  process.env.LAST_BID_MAINNET_RPC_URL ||
  process.env.MAINNET_RPC_URL ||
  "https://api.mainnet-beta.solana.com";
const deps: ExitDeps = {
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
};
export async function POST(req: Request) {
  const j = await boundedBody(req);
  if (!j || typeof j.wallet !== "string" || typeof j.source !== "string")
    return unavailable("Enter a valid wallet and token account.", 400);
  if (!allowance({ cluster: "mainnet-beta", wallet: j.wallet }))
    return unavailable("Try again in a few seconds.", 429);
  try {
    if (j.step === "order") {
      const order = await exitOrder({ wallet: j.wallet, source: j.source }, deps);
      const archived = hasDurableEvidence();
      if (archived) await archiveEvidence(order.evidence, "mainnet-beta");
      return Response.json({ ...order, archived }, { headers });
    }
    if (
      j.step === "receipt" &&
      j.evidence &&
      typeof j.evidence === "object" &&
      typeof j.swapSignature === "string"
    )
      return Response.json(
        await exitReceipt(
          {
            wallet: j.wallet,
            source: j.source,
            evidence: j.evidence,
            swapSignature: j.swapSignature,
          },
          deps,
        ),
        { headers },
      );
    return unavailable("Unknown exit step.", 400);
  } catch (e) {
    return unavailable(
      e instanceof Error
        ? e.message
        : "Exit unavailable. Nothing was signed or sent.",
      409,
    );
  }
}
