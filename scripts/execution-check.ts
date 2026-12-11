import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { SOL, raw } from "../src/core.ts";

// Read-only check: does a Jupiter quote become a transaction that simulates for the actual holder?
// Nothing is signed or sent. Simulation uses sigVerify:false and a replaced blockhash.
type Order = { status: number; payload: any };
type Kind =
  | "executes"
  | "simulation_failed"
  | "payer_unfunded"
  | "needs_cosigner"
  | "source_not_emptied"
  | "no_route_now"
  | "balance_changed"
  | "unknown";
export type Execution = {
  kind: Kind;
  outLamports?: string;
  netLamports?: string;
  error?: string;
};
const ROUTE_CODES = ["NO_ROUTES_FOUND", "COULD_NOT_FIND_ANY_ROUTE"];
const ROUTE_ERRORS = [
  "No routes found",
  "Could not find any route",
  ...ROUTE_CODES,
];
const PAYER_ERRORS = [
  "InsufficientFundsForFee",
  "AccountNotFound",
  "InsufficientFundsForRent",
];
const KINDS: Kind[] = [
  "executes",
  "simulation_failed",
  "payer_unfunded",
  "needs_cosigner",
  "source_not_emptied",
  "no_route_now",
  "balance_changed",
  "unknown",
];

const ABC = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function base58(bytes: Uint8Array) {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let s = "";
  for (; n > 0n; n /= 58n) s = ABC[Number(n % 58n)] + s;
  for (const b of bytes) {
    if (b !== 0) break;
    s = "1" + s;
  }
  return s;
}
function compactU16(b: Buffer, at: number) {
  let value = 0,
    size = 0;
  for (;;) {
    const byte = b[at + size];
    value |= (byte & 0x7f) << (7 * size++);
    if (!(byte & 0x80)) return { value, size };
  }
}

// Reads the signer count and fee payer from a serialized legacy or v0 transaction.
export function txSigners(base64: string) {
  const b = Buffer.from(base64, "base64");
  const sigs = compactU16(b, 0);
  let at = sigs.size + 64 * sigs.value;
  if (b[at] & 0x80) at++;
  const required = b[at];
  const keys = compactU16(b, at + 3);
  const start = at + 3 + keys.size;
  return { required, payer: base58(b.subarray(start, start + 32)) };
}

export function classifyExecution({
  balanceMatches,
  order,
  simulationError,
  signers,
  sourceAfter,
}: {
  balanceMatches: boolean;
  order: Order;
  simulationError: unknown;
  signers?: { required: number; payerIsTaker: boolean };
  sourceAfter?: string | null;
}): Execution {
  if (!balanceMatches) return { kind: "balance_changed" };
  const p = order.payload;
  if (
    [200, 400].includes(order.status) &&
    (ROUTE_CODES.includes(p?.errorCode) || ROUTE_ERRORS.includes(p?.error))
  )
    return { kind: "no_route_now" };
  if (
    order.status !== 200 ||
    typeof p?.transaction !== "string" ||
    !p.transaction ||
    !raw(p?.outAmount)
  )
    return {
      kind: "unknown",
      error: "No usable taker transaction (HTTP " + order.status + ")",
    };
  const fees = [
    p.signatureFeeLamports,
    p.prioritizationFeeLamports,
    p.rentFeeLamports,
  ].reduce(
    (a: bigint, x: unknown) =>
      a + (Number.isSafeInteger(x) ? BigInt(x as number) : 0n),
    0n,
  );
  const outLamports = p.outAmount as string,
    netLamports = String(BigInt(outLamports) - fees);
  if (simulationError === null) {
    if (signers && (signers.required !== 1 || !signers.payerIsTaker))
      return { kind: "needs_cosigner", outLamports, netLamports };
    if (sourceAfter !== undefined && sourceAfter !== "0" && sourceAfter !== "closed")
      return { kind: "source_not_emptied", outLamports, netLamports };
    return { kind: "executes", outLamports, netLamports };
  }
  if (
    typeof simulationError === "string" &&
    PAYER_ERRORS.includes(simulationError)
  )
    return { kind: "payer_unfunded", outLamports, error: simulationError };
  return {
    kind: "simulation_failed",
    outLamports,
    error: JSON.stringify(simulationError).slice(0, 200),
  };
}

export function summarizeExecution(rows:{classification:string;result:Execution}[]){
  const out:Record<string,Record<string,number>>={};
  for(const {classification,result} of rows){
    const s=out[classification]??=Object.fromEntries([['checked',0],...KINDS.map(k=>[k,0]),['netNegative',0]]);
    s.checked++;s[result.kind]++;
    if(result.kind==='executes'&&BigInt(result.netLamports!)<0n)s.netNegative++;
  }
  return out;
}

async function json(url: string, init: RequestInit = {}) {
  try {
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(15000) });
    return { status: r.status, payload: await r.json().catch(() => null) };
  } catch {
    return { status: 0, payload: null };
  }
}

async function main() {
  const rpcUrl =
    process.env.MAINNET_RPC_URL || "https://api.mainnet-beta.solana.com";
  const jup = process.env.JUPITER_API_KEY
    ? { "x-api-key": process.env.JUPITER_API_KEY }
    : {};
  const rpc = async (method: string, params: unknown[]) => {
    for (let i = 0; i < 4; i++) {
      const r = await json(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      if (r.status === 200 && r.payload && "result" in r.payload)
        return r.payload.result;
      await delay(1500 * (i + 1));
    }
    throw Error("RPC " + method + " unavailable");
  };
  const [source = "census/historical-gate-2026-12-10.json", out = "census/execution-check-2026-12-11.json"] =
    process.argv.slice(2);
  const gate = JSON.parse(await readFile(source, "utf8"));
  const targets = gate.wallets.flatMap((w: any) =>
    w.wallet
      ? w.rows
          .filter((r: any) =>
            ["sellable", "sub_cent_route"].includes(r.classification),
          )
          .map((r: any) => ({ wallet: w.wallet, ...r }))
      : [],
  );
  const rows = [];
  for (const [i, r] of targets.entries()) {
    const bal = await rpc("getTokenAccountBalance", [
      r.address,
      { commitment: "confirmed" },
    ]).catch(() => null);
    const balanceMatches = bal?.value?.amount === r.amount;
    let order: Order = { status: 0, payload: null },
      simulationError: unknown = null,
      signers: { required: number; payerIsTaker: boolean } | undefined,
      sourceAfter: string | null | undefined;
    if (balanceMatches) {
      order = await json(
        "https://api.jup.ag/swap/v2/order?" +
          new URLSearchParams({
            inputMint: r.mint,
            outputMint: SOL,
            amount: r.amount,
            taker: r.wallet,
            excludeRouters: "jupiterz",
          }),
        { headers: jup },
      );
      if (
        order.status === 200 &&
        typeof order.payload?.transaction === "string" &&
        order.payload.transaction
      ) {
        const sim = await rpc("simulateTransaction", [
          order.payload.transaction,
          {
            encoding: "base64",
            sigVerify: false,
            replaceRecentBlockhash: true,
            commitment: "confirmed",
            accounts: { encoding: "jsonParsed", addresses: [r.address] },
          },
        ]).catch(() => ({ value: { err: "RpcUnavailable" } }));
        simulationError = sim?.value?.err ?? null;
        const after = sim?.value?.accounts?.[0];
        sourceAfter =
          after === null
            ? "closed"
            : (after?.data?.parsed?.info?.tokenAmount?.amount ?? null);
        const t = txSigners(order.payload.transaction);
        signers = { required: t.required, payerIsTaker: t.payer === r.wallet };
      }
    }
    const result = classifyExecution({
      balanceMatches,
      order,
      simulationError,
      signers,
      sourceAfter,
    });
    rows.push({
      walletHash: r.walletHash,
      address: r.address,
      mint: r.mint,
      amount: r.amount,
      classification: r.classification,
      costKnown: r.costMicros !== null,
      poolCoverage: r.poolCoverage ?? null,
      quotedOutLamports: r.outLamports,
      router: typeof order.payload?.router === "string" ? order.payload.router : null,
      signatureFeePayer:
        typeof order.payload?.signatureFeePayer === "string"
          ? order.payload.signatureFeePayer
          : null,
      result,
      rowHash: r.rowHash,
      checkedAt: new Date().toISOString(),
    });
    process.stderr.write(
      `${i + 1}/${targets.length} ${r.classification} ${result.kind}\n`,
    );
    await delay(1100);
  }
  const report = {
    schema: "last-bid-execution-check/1",
    source,
    method:
      "Jupiter swap/v2/order with the holder as taker and JupiterZ excluded, then mainnet simulateTransaction (sigVerify:false, replaced blockhash) reading the source account afterwards. Executes means the simulation succeeded, the holder is the only required signer and fee payer, and the source account ends empty or closed. Read-only: nothing signed or sent.",
    rpcOrigin: new URL(rpcUrl).origin,
    checkedAt: new Date().toISOString(),
    summary: summarizeExecution(rows),
    rows,
  };
  await writeFile(out, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report.summary, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  await main();
