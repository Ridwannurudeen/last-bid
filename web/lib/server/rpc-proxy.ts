import { isIP } from "node:net";
import {
  PACKET_DATA_SIZE,
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { base58Width, TOKEN, TOKEN22 } from "../../../src/core.ts";
import { PUMP } from "../../../src/pump-acquisition.ts";
import { walletPriorityFee } from "../wallet-overhead.ts";
import {
  allowedBurnSendPrograms,
  allowedReceiptSendPrograms,
  allowedSendPrograms,
  COMPUTE_BUDGET_PROGRAM,
  LIGHTHOUSE_PROGRAM,
  PUMP_CLOSE_ACCUMULATOR,
  pumpAccumulator,
} from "./exit.ts";
import type { Env } from "./evidence-store.ts";
import { boundedBody, unavailable } from "./market.ts";
import { upstreamBudget } from "./upstream-budget.ts";

// Browsers are refused by the public mainnet RPC, so the sale flow's own reads and sends go through here.
const METHODS = [
  "getGenesisHash",
  "getLatestBlockhash",
  "getBlockHeight",
  "isBlockhashValid",
  "getFeeForMessage",
  "simulateTransaction",
  "sendTransaction",
  "getSignatureStatuses",
  "getTransaction",
];
const maxResponseBytes = 1024 * 1024;

function sameSite(req: Request, configured: string | undefined) {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  try {
    const site = new URL(configured || origin);
    if (site.origin !== origin) return false;
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(site.hostname);
    if (site.protocol !== "https:" && !(local && site.protocol === "http:"))
      return false;
    return (
      Boolean(configured) ||
      site.host === (req.headers.get("host") ?? new URL(req.url).host)
    );
  } catch {
    return false;
  }
}

const minute = 60_000,
  maxIps = 512;
const budgets = new Map<string, { calls: number[]; sends: number[] }>();
function allowed(req: Request, send: boolean) {
  // As in preview-budget, nginx overwrites X-Real-IP. Missing/invalid IPs share one bucket.
  const address = req.headers.get("x-real-ip");
  const ip = address && isIP(address) ? address : "unverified";
  const now = Date.now(),
    cutoff = now - minute;
  let budget = budgets.get(ip);
  if (!budget) {
    if (budgets.size >= maxIps) {
      for (const [key, b] of budgets)
        if (b.calls[b.calls.length - 1] <= cutoff) budgets.delete(key);
      if (budgets.size >= maxIps) return false;
    }
    budget = { calls: [], sends: [] };
    budgets.set(ip, budget);
  }
  // Exact rolling windows; at most 60 + 6 timestamps per IP.
  for (const times of [budget.calls, budget.sends])
    while (times.length && times[0] <= cutoff) times.shift();
  if (budget.calls.length >= 60) return false;
  budget.calls.push(now);
  if (send) {
    if (budget.sends.length >= 6) return false;
    budget.sends.push(now);
  }
  return true;
}

// Reclaims must pass the fee bound even without Lighthouse, when the general
// program allowlist would otherwise accept any ComputeBudget instruction.
function permittedReclaim(tx: VersionedTransaction): boolean | null {
  const { staticAccountKeys, compiledInstructions, header } = tx.message;
  const reclaim = compiledInstructions.some((ix) => {
    const program = staticAccountKeys[ix.programIdIndex]?.toBase58();
    return (
      ((program === TOKEN || program === TOKEN22) && ix.data[0] === 38) ||
      (program === PUMP && Buffer.from(ix.data).equals(PUMP_CLOSE_ACCUMULATOR))
    );
  });
  if (!reclaim) return null;
  if (
    tx.version !== 0 ||
    header.numRequiredSignatures !== 1 ||
    tx.message.addressTableLookups.length
  )
    return false;
  const { payerKey, instructions } = TransactionMessage.decompile(tx.message);
  walletPriorityFee(instructions);
  const [limit, ...actions] = instructions.filter((ix) => {
    const program = ix.programId.toBase58();
    return (
      program !== LIGHTHOUSE_PROGRAM &&
      (program !== COMPUTE_BUDGET_PROGRAM || ix.data[0] === 2)
    );
  });
  if (
    !actions.length ||
    actions.length > 19 ||
    limit.programId.toBase58() !== COMPUTE_BUDGET_PROGRAM
  )
    return false;
  const units = limit.data.readUInt32LE(1);
  const { programId, data, keys } = actions[0];
  if (programId.toBase58() === PUMP) {
    const [event] = PublicKey.findProgramAddressSync(
      [Buffer.from("__event_authority")],
      programId,
    );
    return (
      actions.length === 1 &&
      units === 100_000 &&
      data.equals(PUMP_CLOSE_ACCUMULATOR) &&
      keys.length === 4 &&
      keys[0].pubkey.equals(payerKey) &&
      keys[0].isSigner &&
      keys[1].pubkey.toBase58() === pumpAccumulator(payerKey.toBase58()) &&
      keys[1].isWritable &&
      keys[2].pubkey.equals(event) &&
      !keys[2].isWritable &&
      keys[3].pubkey.equals(programId) &&
      !keys[3].isWritable
    );
  }
  const sources = new Set<string>();
  return (
    units === 10_000 + 3_000 * actions.length &&
    actions.every(({ programId, data, keys }) => {
      const program = programId.toBase58();
      if (
        (program !== TOKEN && program !== TOKEN22) ||
        data.length !== 1 ||
        data[0] !== 38 ||
        keys.length !== 3
      )
        return false;
      const source = keys[0].pubkey.toBase58();
      if (sources.has(source)) return false;
      sources.add(source);
      return (
        keys[0].isWritable &&
        !keys[0].pubkey.equals(payerKey) &&
        keys[1].pubkey.equals(payerKey) &&
        keys[2].pubkey.equals(payerKey) &&
        keys[2].isSigner
      );
    })
  );
}

function permittedTransaction(params: unknown) {
  if (
    !Array.isArray(params) ||
    params.length !== 2 ||
    params[1]?.encoding !== "base64" ||
    typeof params[0] !== "string"
  )
    return false;
  try {
    const bytes = Buffer.from(params[0], "base64");
    if (
      bytes.length > PACKET_DATA_SIZE ||
      bytes.toString("base64") !== params[0]
    )
      return false;
    const tx = VersionedTransaction.deserialize(bytes);
    if (!bytes.equals(tx.serialize())) return false;
    return (
      permittedReclaim(tx) ??
      (allowedSendPrograms(tx) ||
        allowedReceiptSendPrograms(tx) ||
        allowedBurnSendPrograms(tx))
    );
  } catch {
    return false;
  }
}

function permittedBlockHeight(params: unknown) {
  return (
    Array.isArray(params) &&
    params.length === 1 &&
    params[0]?.commitment === "finalized" &&
    Object.keys(params[0]).length === 1
  );
}

// The reclaim UI checks signed bytes and computes actual wallet deltas from this confirmed response.
function permittedLookup(params: unknown) {
  if (!Array.isArray(params) || params.length !== 2) return false;
  const [signature, options] = params;
  return (
    base58Width(signature, 64) &&
    signature !== "1".repeat(64) &&
    options?.encoding === "base64" &&
    options.commitment === "confirmed" &&
    options.maxSupportedTransactionVersion === 0 &&
    Object.keys(options).length === 3
  );
}

export async function rpcProxy(
  req: Request,
  rpcUrl: string,
  transport: typeof fetch = fetch,
  publicOrigin = process.env.LAST_BID_PUBLIC_ORIGIN,
  env: Env = process.env,
) {
  if (!sameSite(req, publicOrigin))
    return Response.json({ error: "Not allowed." }, { status: 403 });
  const signal = AbortSignal.any([req.signal, AbortSignal.timeout(9000)]);
  const j = await boundedBody(req, 4096, signal);
  if (signal.aborted) return unavailable("RPC request expired.", 504);
  if (!allowed(req, j?.method === "sendTransaction"))
    return Response.json({ error: "Too many requests." }, { status: 429 });
  if (!j || typeof j.method !== "string" || !METHODS.includes(j.method))
    return Response.json({ error: "RPC method not allowed." }, { status: 400 });
  if (j.method === "getBlockHeight" && !permittedBlockHeight(j.params))
    return Response.json(
      { error: "Block height lookup not allowed." },
      { status: 400 },
    );
  if (j.method === "sendTransaction" && !permittedTransaction(j.params))
    return Response.json(
      { error: "Transaction not allowed." },
      { status: 400 },
    );
  if (j.method === "getTransaction" && !permittedLookup(j.params))
    return Response.json(
      { error: "Transaction lookup not allowed." },
      { status: 400 },
    );
  const admit = upstreamBudget(
    "mainnet-beta",
    j.method === "sendTransaction" ? "sale" : "preview",
    env,
    transport,
  );
  const admitted = await admit("rpc", signal, rpcUrl);
  if (signal.aborted) return unavailable("RPC request expired.", 504);
  if (!admitted) return unavailable("RPC request budget unavailable.", 429);
  try {
    const r = await transport(rpcUrl, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: j.id ?? 1,
        method: j.method,
        params: Array.isArray(j.params) ? j.params : [],
      }),
    });
    signal.throwIfAborted();
    if (!r.body || Number(r.headers.get("content-length")) > maxResponseBytes) {
      await r.body?.cancel();
      return unavailable("RPC response unavailable.", 502);
    }
    const reader = r.body
      .pipeThrough(new TransformStream<Uint8Array, Uint8Array>(), { signal })
      .getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if ((size += value.length) > maxResponseBytes) {
        await reader.cancel();
        return unavailable("RPC response unavailable.", 502);
      }
      chunks.push(value);
    }
    let body = Buffer.concat(chunks);
    if (j.method === "sendTransaction") {
      // web3.js keeps only error.message, so carry the preflight error code into it.
      const reply = JSON.parse(body.toString("utf8"));
      const err = reply?.error?.data?.err;
      if (err != null && typeof reply.error.message === "string") {
        reply.error.message += ": " + JSON.stringify(err);
        body = Buffer.from(JSON.stringify(reply));
      }
    }
    return new Response(body, {
      status: r.status,
      headers: {
        "content-type": "application/json",
        "cache-control": "no-store",
      },
    });
  } catch {
    return signal.aborted
      ? unavailable("RPC request expired.", 504)
      : unavailable("RPC response unavailable.", 502);
  }
}
