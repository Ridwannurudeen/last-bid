import { exitOrder, exitReceipt } from "../../../lib/server/exit";
import { exitDeps as deps } from "../../../lib/server/exit-deps";
import { allowance } from "../../../lib/server/devnet";
import { boundedBody, unavailable } from "../../../lib/server/market";
import {
  archiveEvidence,
  hasDurableEvidence,
} from "../../../lib/server/evidence-store";
export const runtime = "nodejs";
export const maxDuration = 30;
const headers = { "cache-control": "no-store" };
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
