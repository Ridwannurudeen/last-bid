import { pubkey } from "../../../../src/core.ts";
import { ExitNoRouteError, ExitRateLimitError, burnOrder, exitOrder, exitPreview, exitReceipt } from "../../../lib/server/exit.ts";
import { exitDepsForSignal } from "../../../lib/server/exit-deps.ts";
import { allowance } from "../../../lib/server/devnet.ts";
import { boundedBody, unavailable } from "../../../lib/server/market.ts";
import { previewAllowance } from "../../../lib/server/preview-budget.ts";
import {
  archiveEvidence,
  hasDurableEvidence,
} from "../../../lib/server/evidence-store.ts";
export const runtime = "nodejs";
export const maxDuration = 30;
const headers = { "cache-control": "no-store" };
export async function POST(req: Request) {
  const j = await boundedBody(req);
  if (!j || typeof j.wallet !== "string" || typeof j.source !== "string")
    return unavailable("Enter a valid wallet and token account.", 400);
  if (j.step === "preview" && (!pubkey(j.wallet) || !pubkey(j.source)))
    return unavailable("Enter a valid wallet and token account.", 400);
  // Previews count separately, so reading a wallet cannot hold up its holder's own sale.
  if (
    j.step === "preview"
      ? !previewAllowance(j.wallet, req.headers.get("x-real-ip"))
      : !allowance({ cluster: "mainnet-beta", wallet: j.wallet })
  )
    return unavailable("Try again in a few seconds.", 429);
  const signal = AbortSignal.any([req.signal, AbortSignal.timeout(25_000)]);
  const deps = exitDepsForSignal(signal, j.step === "preview" ? "preview" : "sale");
  try {
    if (j.step === "preview")
      return Response.json(
        await exitPreview({ wallet: j.wallet, source: j.source }, deps),
        { headers },
      );
    if (j.step === "order") {
      const order = await exitOrder({ wallet: j.wallet, source: j.source }, deps);
      const archived = hasDurableEvidence();
      if (archived) await archiveEvidence(order.evidence, "mainnet-beta", undefined, undefined, signal);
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
    if (j.step === "burn") {
      const order = await burnOrder({ wallet: j.wallet, source: j.source }, deps);
      const archived = hasDurableEvidence();
      if (archived) await archiveEvidence(order.evidence, "mainnet-beta", undefined, undefined, signal);
      return Response.json({ ...order, archived }, { headers });
    }
    return unavailable("Unknown exit step.", 400);
  } catch (e) {
    if (signal.aborted) return unavailable("The request timed out. Try again shortly.", 503);
    if (e instanceof ExitRateLimitError) return unavailable(e.message, 429);
    if (j.step === "preview" && e instanceof ExitNoRouteError)
      return Response.json({ error: e.message, code: "NO_SALE_ROUTE" }, { status: 409, headers });
    return unavailable(
      e instanceof Error
        ? e.message
        : "Exit unavailable. Nothing was signed or sent.",
      409,
    );
  }
}
