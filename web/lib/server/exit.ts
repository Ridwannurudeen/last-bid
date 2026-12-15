import {
  ComputeBudgetProgram,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { hash, pubkey, raw, SOL, TOKEN, TOKEN22 } from "../../../src/core.ts";
import { PUMP } from "../../../src/pump-acquisition.ts";
import { createHash } from "node:crypto";

// Exit through the open market: the holder sells the full balance on Jupiter, then closes the
// emptied account with a memo that anchors the evidence hash on chain. The server never signs.
export const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const ROUTE_CODES = ["NO_ROUTES_FOUND", "COULD_NOT_FIND_ANY_ROUTE"];
const SWAP_ROUTERS = new Set([
  "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
  "DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH",
  "proVF4pMXVaYqmy4NjniPh4pqKNfMmsihgd4wdkCX3u",
]);
// The RPC relay and signable orders must agree before a wallet is asked to approve a route.
const SEND_PROGRAMS = new Set([
  SystemProgram.programId.toBase58(), ComputeBudgetProgram.programId.toBase58(), TOKEN, TOKEN22,
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo", MEMO_PROGRAM,
  ...SWAP_ROUTERS,
  PUMP,
]);
export function allowedSendPrograms(tx: VersionedTransaction): boolean {
  // V0 can load accounts from lookup tables, but invoked program IDs must be static.
  const { compiledInstructions, staticAccountKeys } = tx.message;
  return compiledInstructions.length > 0 && compiledInstructions.every((ix) => {
    const program = staticAccountKeys[ix.programIdIndex];
    return program !== undefined && SEND_PROGRAMS.has(program.toBase58());
  });
}
// Wallets such as Phantom may add these to a receipt before signing it. Neither moves funds.
export const COMPUTE_BUDGET_PROGRAM = ComputeBudgetProgram.programId.toBase58();
export const LIGHTHOUSE_PROGRAM = "L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95";
// The relay may carry a wallet-adjusted receipt: one signer, only a token-account close, the
// Last Bid memo, and wallet overhead. This never widens what allowedSendPrograms accepts.
export function allowedReceiptSendPrograms(tx: VersionedTransaction): boolean {
  const { compiledInstructions, staticAccountKeys, header } = tx.message;
  if (tx.version !== 0 || header.numRequiredSignatures !== 1 || tx.message.addressTableLookups.length) return false;
  let memos = 0, closes = 0;
  for (const ix of compiledInstructions) {
    const program = staticAccountKeys[ix.programIdIndex]?.toBase58();
    if (program === COMPUTE_BUDGET_PROGRAM || program === LIGHTHOUSE_PROGRAM) continue;
    if (program === MEMO_PROGRAM) {
      // Defined below; evaluated only when the relay calls this.
      if (!RECEIPT_MEMO.test(Buffer.from(ix.data).toString("utf8"))) return false;
      memos++;
    } else if ((program === TOKEN || program === TOKEN22) && ix.data.length === 1 && ix.data[0] === 9) closes++;
    else return false;
  }
  return memos === 1 && closes <= 1;
}
// The relay may also carry a single-transaction burn+close+memo: one signer, one SPL/Token-2022
// Burn (full balance) + CloseAccount on the same account and program, one last-bid:burn:v1 memo,
// and wallet compute/Lighthouse overhead. Anything else is refused.
export function allowedBurnSendPrograms(tx: VersionedTransaction): boolean {
  const { compiledInstructions, staticAccountKeys, header } = tx.message;
  if (tx.version !== 0 || header.numRequiredSignatures !== 1 || tx.message.addressTableLookups.length) return false;
  let burnIx: { program: string; accountIdx: number } | null = null;
  let closeIx: { program: string; accountIdx: number } | null = null;
  let memoAccount: string | null = null;
  for (const ix of compiledInstructions) {
    const program = staticAccountKeys[ix.programIdIndex]?.toBase58();
    if (program === COMPUTE_BUDGET_PROGRAM || program === LIGHTHOUSE_PROGRAM) continue;
    if ((program === TOKEN || program === TOKEN22) && ix.data.length === 9 && ix.data[0] === 8) {
      if (burnIx || ix.accountKeyIndexes.length !== 3 || ix.accountKeyIndexes[2] !== 0) return false;
      burnIx = { program, accountIdx: ix.accountKeyIndexes[0] };
    } else if ((program === TOKEN || program === TOKEN22) && ix.data.length === 1 && ix.data[0] === 9) {
      if (closeIx || ix.accountKeyIndexes.length !== 3 || ix.accountKeyIndexes[1] !== 0 || ix.accountKeyIndexes[2] !== 0) return false;
      closeIx = { program, accountIdx: ix.accountKeyIndexes[0] };
    } else if (program === MEMO_PROGRAM) {
      if (memoAccount !== null || ix.accountKeyIndexes.length !== 1 || ix.accountKeyIndexes[0] !== 0) return false;
      const m = BURN_MEMO.exec(Buffer.from(ix.data).toString("utf8"));
      if (!m || !pubkey(m[2])) return false;
      memoAccount = m[2];
    } else return false;
  }
  if (!burnIx || !closeIx || memoAccount === null) return false;
  if (burnIx.program !== closeIx.program || burnIx.accountIdx !== closeIx.accountIdx) return false;
  return staticAccountKeys[burnIx.accountIdx]?.toBase58() === memoAccount;
}
// A compiled instruction count that ignores wallet-added compute budget and Lighthouse overhead.
const walletOverhead = (program: unknown) => program === COMPUTE_BUDGET_PROGRAM || program === LIGHTHOUSE_PROGRAM;
export class ExitNoRouteError extends Error {}
export class ExitRateLimitError extends Error {}
export type ExitDeps = {
  rpc: (method: string, params: unknown[]) => Promise<any>;
  fetchJson: (
    url: string,
    headers: Record<string, string>,
  ) => Promise<{ status: number; payload: any }>;
  now: () => string;
  jupiterHeaders?: Record<string, string>;
  coingeckoHeaders?: Record<string, string>;
};
const known = (x: unknown) => Number.isSafeInteger(x) && (x as number) >= 0;
const fee = (x: unknown) => (known(x) ? BigInt(x as number) : 0n);
// One signature at the Solana base fee: the close-and-memo receipt, or a burn-and-close.
const BASE_FEE_LAMPORTS = "5000";
const MARKET_DEADLINE_MS = 4000;
// A decimal or exponent string as an exact integer coefficient and power-of-ten scale.
function decimal(x: unknown) {
  if (typeof x !== "string" && typeof x !== "number") return null;
  const m = /^(\d+)(?:\.(\d*))?(?:e([+-]?\d{1,3}))?$/i.exec(String(x));
  if (!m) return null;
  const digits = m[1] + (m[2] ?? ""),
    scale = (m[2] ?? "").length - Number(m[3] ?? 0);
  return scale < 0
    ? { c: BigInt(digits) * 10n ** BigInt(-scale), s: 0n }
    : { c: BigInt(digits), s: BigInt(scale) };
}
const text = (x: unknown) =>
  typeof x === "string" || typeof x === "number" ? String(x) : null;
class Late extends Error {}
function deadline<T>(work: Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Late("Market data did not arrive in time.")),
        MARKET_DEADLINE_MS,
      );
    }),
  ]).finally(() => clearTimeout(timer));
}

// CoinGecko's on-chain view of the same balance, shown beside the bid. It is kept out of the
// anchored evidence, and a missing or slow read never blocks the sale.
async function marketMark(
  deps: ExitDeps,
  h: { mint: string; amount: string; decimals: number | null },
  outLamports: string,
) {
  const headers = deps.coingeckoHeaders ?? {};
  const pro = Boolean(headers["x-cg-pro-api-key"]);
  const url =
    (pro
      ? "https://pro-api.coingecko.com/api/v3/onchain"
      : "https://api.geckoterminal.com/api/v2") +
    "/networks/solana/tokens/" +
    h.mint;
  const priceUrl =
    (pro ? "https://pro-api.coingecko.com" : "https://api.coingecko.com") +
    "/api/v3/simple/price?ids=solana&vs_currencies=usd&include_last_updated_at=true";
  const source = pro ? "coingecko" : "geckoterminal";
  const [token, sol] = await Promise.allSettled([
    deadline(deps.fetchJson(url, headers)).then((read) => ({ ...read, at: deps.now() })),
    deadline(deps.fetchJson(priceUrl, headers)),
  ]);
  const at = token.status === "fulfilled" ? token.value.at : deps.now();
  const tokenData =
    token.status === "fulfilled" && token.value.status === 200
      ? token.value.payload?.data
      : null;
  const solData =
    sol.status === "fulfilled" && sol.value.status === 200
      ? sol.value.payload?.solana
      : null;
  const clock = Date.parse(deps.now()), timestamp = solData?.last_updated_at * 1000;
  const rate = decimal(solData?.usd);
  const solUsd = rate?.c && Number.isSafeInteger(solData.last_updated_at) &&
    timestamp >= clock - 10 * 60 * 1000 && timestamp <= clock + 10000 &&
    (pro || typeof solData.usd === "number") ? rate : null;
  const conversion = {
    solUsdMicros: solUsd === null ? null : String((solUsd.c * 1000000n) / 10n ** solUsd.s),
    solUsdAt: solUsd === null ? null : new Date(timestamp).toISOString(),
  };
  const a = tokenData?.attributes;
  if (
    tokenData?.id !== "solana_" + h.mint ||
    tokenData.type !== "token" ||
    a?.address !== h.mint
  )
    return {
      available: false,
      source,
      url,
      priceUrl,
      ...conversion,
      reason:
        token.status === "rejected" && token.reason instanceof Error
          ? token.reason.message
          : "No token data was returned for this mint.",
      at,
    };
  const price = decimal(a.price_usd), reserve = decimal(a.total_reserve_in_usd);
  const trade = a.last_trade_timestamp;
  const tradeSeconds = typeof trade === "string" && /^\d{1,12}$/.test(trade) ? Number(trade) : trade;
  const mark = price && h.decimals !== null && h.decimals >= 0 && h.decimals <= 255
    ? { c: price.c * BigInt(h.amount), s: price.s + BigInt(h.decimals) } : null;
  const bid = solUsd ? { c: BigInt(outLamports) * solUsd.c, s: solUsd.s + 9n } : null;
  const markScaled = mark && bid ? mark.c * 10n ** bid.s : null;
  const bidScaled = mark && bid ? bid.c * 10n ** mark.s : null;
  const share = markScaled && bidScaled !== null ? bidScaled * 100n / markScaled : null;
  return {
    available: true,
    source,
    url,
    priceUrl,
    name: text(a.name),
    symbol: text(a.symbol),
    priceUsd: price ? text(a.price_usd) : null,
    reserveUsd: reserve ? text(a.total_reserve_in_usd) : null,
    volume24hUsd: decimal(a.volume_usd?.h24) ? text(a.volume_usd.h24) : null,
    lastTradeAt: Number.isSafeInteger(tradeSeconds) && tradeSeconds > 0 && tradeSeconds * 1000 <= Date.parse(at) + 120000
      ? new Date(tradeSeconds * 1000).toISOString() : null,
    markMicros: mark === null ? null : String((mark.c * 1000000n) / 10n ** mark.s),
    ...conversion,
    bidMicros: bid === null ? null : String((bid.c * 1000000n) / 10n ** bid.s),
    bidPercent: share === null ? null : share === 0n && bidScaled! > 0n ? "under 1%" : String(share) + "%",
    bidRelation: markScaled === null || bidScaled === null ? null :
      bidScaled === markScaled ? "equal" : bidScaled < markScaled ? "bid_below_mark" : "bid_above_mark",
    at,
  };
}

async function holding(deps: ExitDeps, wallet: string, source: string) {
  const a = (
    await deps.rpc("getAccountInfo", [
      source,
      { encoding: "jsonParsed", commitment: "confirmed" },
    ])
  )?.value;
  const i = a?.data?.parsed?.info;
  if (
    !a ||
    ![TOKEN, TOKEN22].includes(a.owner) ||
    !i ||
    i.owner !== wallet ||
    !pubkey(i.mint) ||
    !raw(i.tokenAmount?.amount)
  )
    throw Error("This token account is not held by this wallet.");
  if (
    i.state !== "initialized" ||
    i.delegate ||
    (i.closeAuthority && i.closeAuthority !== wallet)
  )
    throw Error(
      "This token account is frozen, delegated or controlled by another close authority.",
    );
  if (i.mint === SOL) throw Error("Wrapped SOL is not supported.");
  return {
    mint: i.mint as string,
    amount: i.tokenAmount.amount as string,
    decimals: Number.isInteger(i.tokenAmount.decimals)
      ? (i.tokenAmount.decimals as number)
      : null,
    tokenProgram: a.owner as string,
    lamports: String(a.lamports),
  };
}

// The checks both the signable order and the wallet-free preview share: the holder's own
// transferable account, an exact-balance taker quote, and the charges the holder pays.
async function quoteExit(
  { wallet, source }: { wallet: string; source: string },
  deps: ExitDeps,
  needTransaction: boolean,
) {
  if (!pubkey(wallet) || !pubkey(source))
    throw Error("Enter a valid wallet and token account address.");
  const h = await holding(deps, wallet, source);
  if (h.amount === "0") throw Error("This token account is empty.");
  // JupiterZ quotes need a market maker's co-signature, so the holder could not sign them alone.
  const url =
    "https://api.jup.ag/swap/v2/order?" +
    new URLSearchParams({
      inputMint: h.mint,
      outputMint: SOL,
      amount: h.amount,
      taker: wallet,
      excludeRouters: "jupiterz",
    });
  const { status, payload: p } = await deps.fetchJson(
    url,
    deps.jupiterHeaders ?? {},
  );
  if (status === 429) throw new ExitRateLimitError("Jupiter is busy. Try again shortly.");
  if ([200, 400].includes(status) && ROUTE_CODES.includes(p?.errorCode))
    throw new ExitNoRouteError("No sale route was returned for this full balance.");
  if (
    status !== 200 ||
    p?.inputMint !== h.mint ||
    p?.outputMint !== SOL ||
    p?.inAmount !== h.amount ||
    p?.taker !== wallet ||
    (typeof p?.signatureFeePayer === "string" &&
      p.signatureFeePayer !== wallet) ||
    (needTransaction && (typeof p?.transaction !== "string" || !p.transaction)) ||
    !raw(p?.outAmount)
  )
    throw Error("The sale quote could not be verified for this exact balance.");
  const quotedAt = deps.now();
  // Jupiter names a payer for each charge. Only the holder's own charges count against the
  // sale; a positive charge with no stated payer is counted but leaves the fees incomplete.
  const charges = (
    [
      ["signature", p.signatureFeeLamports, p.signatureFeePayer],
      ["priority", p.prioritizationFeeLamports, p.prioritizationFeePayer],
      ["rent", p.rentFeeLamports, p.rentFeePayer],
    ] as const
  ).map(([kind, lamports, payer]) => ({
    kind,
    lamports: known(lamports) ? String(lamports) : null,
    payer: typeof payer === "string" ? payer : null,
  }));
  const networkFeeLamports = String(
    charges
      .filter((c) => c.payer === null || c.payer === wallet)
      .reduce((sum, c) => sum + fee(Number(c.lamports)), 0n),
  );
  const evidence = {
    schema: "last-bid-exit/1",
    mode: "mainnet-readonly",
    wallet,
    source,
    mint: h.mint,
    amount: h.amount,
    tokenProgram: h.tokenProgram,
    quote: {
      venue: "jupiter",
      url,
      requestId: typeof p.requestId === "string" ? p.requestId : null,
      router: typeof p.router === "string" ? p.router : null,
      outLamports: p.outAmount as string,
      minOutLamports: raw(p.otherAmountThreshold)
        ? (p.otherAmountThreshold as string)
        : null,
      charges,
      networkFeeLamports,
      feesComplete: charges.every(
        (c) => c.lamports !== null && (c.lamports === "0" || c.payer !== null),
      ),
      at: quotedAt,
    },
    accountDepositLamports: h.lamports,
    closeFeeLamports: BASE_FEE_LAMPORTS,
    burnAlternative: {
      proceedsLamports: "0",
      feeLamports: BASE_FEE_LAMPORTS,
      saleRecord: false,
    },
  };
  return {
    h,
    evidence,
    networkFeeLamports,
    transaction:
      typeof p.transaction === "string" && p.transaction
        ? (p.transaction as string)
        : null,
    unsignedReason: text(p.errorMessage),
  };
}

export async function exitOrder(
  { wallet, source }: { wallet: string; source: string },
  deps: ExitDeps,
) {
  const q = await quoteExit({ wallet, source }, deps, true);
  const [market, simulation] = await Promise.all([
    marketMark(deps, q.h, q.evidence.quote.outLamports),
    simulateSale(deps, wallet, source, q.h.tokenProgram, q.transaction, q.unsignedReason, true),
  ]);
  const evidence = {
    ...q.evidence,
    quote: { ...q.evidence.quote, messageHash: transactionMessageHash(q.transaction as string) },
  };
  return {
    evidence,
    evidenceHash: hash(evidence),
    market,
    simulation,
    transaction: q.transaction as string,
    outLamports: q.evidence.quote.outLamports,
    networkFeeLamports: q.networkFeeLamports,
    accountDepositLamports: q.h.lamports,
  };
}

function transactionMessageHash(base64: string) {
  const { message } = VersionedTransaction.deserialize(Buffer.from(base64, "base64"));
  return createHash("sha256").update(message.serialize()).digest("hex");
}

// The quoted sale must be paid and signed only by this wallet, so index 0 of the simulation's
// balance arrays is the holder. Null when there is no transaction.
function holderTransaction(transaction: string | null, wallet: string) {
  if (!transaction) return null;
  let tx: VersionedTransaction | null = null;
  try {
    tx = VersionedTransaction.deserialize(Buffer.from(transaction, "base64"));
  } catch {
    tx = null;
  }
  if (
    !tx ||
    tx.message.header.numRequiredSignatures !== 1 ||
    tx.message.staticAccountKeys[0]?.toBase58() !== wallet
  )
    throw Error("The quoted sale is not paid and signed only by this wallet.");
  return tx;
}

// Raised when the other accounts of a simulation cannot be attributed with certainty. The
// simulation then reports no sale figure rather than falling back to the raw wallet change.
class Unresolved extends Error {}
const ALT_PROGRAM = "AddressLookupTab1e1111111111111111111111111";
const SYSTEM_PROGRAM = "11111111111111111111111111111111";
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function fromBase58(s: string) {
  let n = 0n,
    zeros = 0;
  for (const c of s) {
    const d = B58.indexOf(c);
    if (d < 0) return null;
    n = n * 58n + BigInt(d);
  }
  for (const c of s) {
    if (c !== "1") break;
    zeros++;
  }
  let hex = n === 0n ? "" : n.toString(16);
  if (hex.length % 2) hex = "0" + hex;
  return Buffer.concat([Buffer.alloc(zeros), Buffer.from(hex, "hex")]);
}
// What the simulation's instructions did, reduced to the facts the attribution needs. Every
// instruction also yields `any`, the accounts it names.
type Ev =
  | { k: "any"; accounts: string[] }
  | { k: "fund"; from: string; to: string; lamports: bigint }
  | { k: "close"; program: string; account: string; destination: string; owner: string }
  | { k: "init"; account: string; mint: string; owner: string }
  | { k: "setAuthority"; account: string }
  | { k: "pumpClose"; user: string; account: string };
const addr = (x: unknown) => (typeof x === "string" ? x : "");
function decodeRaw(program: string, accounts: string[], data: Buffer, out: Ev[]) {
  out.push({ k: "any", accounts });
  if (program === SYSTEM_PROGRAM && data.length >= 12) {
    const type = data.readUInt32LE(0);
    if (type === 0 || type === 2)
      out.push({ k: "fund", from: accounts[0], to: accounts[1], lamports: data.readBigUInt64LE(4) });
    else if (type === 3 && data.length >= 44) {
      const seed = data.readBigUInt64LE(36);
      const at = 44 + Number(seed);
      if (seed < 1024n && data.length >= at + 8)
        out.push({ k: "fund", from: accounts[0], to: accounts[1], lamports: data.readBigUInt64LE(at) });
    }
  } else if (program === TOKEN || program === TOKEN22) {
    const op = data[0];
    if (op === 9) out.push({ k: "close", program, account: accounts[0], destination: accounts[1], owner: accounts[2] });
    else if (op === 1) out.push({ k: "init", account: accounts[0], mint: accounts[1], owner: accounts[2] });
    else if ((op === 16 || op === 18) && data.length >= 33)
      out.push({ k: "init", account: accounts[0], mint: accounts[1], owner: new PublicKey(data.subarray(1, 33)).toBase58() });
    else if (op === 6) out.push({ k: "setAuthority", account: accounts[0] });
  } else if (program === PUMP && data.length >= 8 && data.subarray(0, 8).equals(PUMP_CLOSE_ACCUMULATOR))
    out.push({ k: "pumpClose", user: accounts[0], account: accounts[1] });
}
// The RPC's jsonParsed form, which it uses for the System and token programs.
function decodeParsed(program: string, p: any, out: Ev[]) {
  const info = p?.info ?? {};
  out.push({ k: "any", accounts: Object.values(info).filter((v) => typeof v === "string") as string[] });
  if (program === SYSTEM_PROGRAM) {
    if (["createAccount", "createAccountWithSeed", "transfer"].includes(p?.type) && !known(info.lamports) && !raw(info.lamports))
      throw new Unresolved("A system transfer amount could not be read.");
    if (p?.type === "createAccount" || p?.type === "createAccountWithSeed")
      out.push({ k: "fund", from: addr(info.source), to: addr(info.newAccount), lamports: BigInt(info.lamports ?? 0) });
    else if (p?.type === "transfer")
      out.push({ k: "fund", from: addr(info.source), to: addr(info.destination), lamports: BigInt(info.lamports ?? 0) });
  } else if (program === TOKEN || program === TOKEN22) {
    if (p?.type === "closeAccount")
      out.push({ k: "close", program, account: addr(info.account), destination: addr(info.destination), owner: addr(info.owner) });
    else if (["initializeAccount", "initializeAccount2", "initializeAccount3"].includes(p?.type))
      out.push({ k: "init", account: addr(info.account), mint: addr(info.mint), owner: addr(info.owner) });
    else if (p?.type === "setAuthority")
      out.push({ k: "setAuthority", account: addr(info.account ?? info.mint) });
  }
}
// pump.fun's close_user_volume_accumulator discriminator, from its published IDL
// (pump-fun/pump-public-docs, idl/pump.json). The account is the PDA ["user_volume_accumulator", user]
// of the pump program, and only its user can close it.
export const PUMP_CLOSE_ACCUMULATOR = Buffer.from([249, 69, 164, 218, 150, 103, 84, 138]);
export const pumpAccumulator = (wallet: string) =>
  PublicKey.findProgramAddressSync(
    [Buffer.from("user_volume_accumulator"), new PublicKey(wallet).toBuffer()],
    new PublicKey(PUMP),
  )[0].toBase58();

// Simulate the holder's own unsigned quote over read-only RPC. Signatures are not checked and
// the blockhash is replaced, so nothing here can be signed or sent.
async function simulateSale(
  deps: ExitDeps,
  wallet: string,
  source: string,
  tokenProgram: string,
  transaction: string | null,
  unsignedReason: string | null,
  signable = false,
) {
  const tx = holderTransaction(transaction, wallet);
  if (signable && tx && !allowedSendPrograms(tx))
    throw Error("This route uses an unsupported program. Nothing was signed or sent.");
  if (!tx)
    return {
      status: "unavailable" as const,
      reason:
        "Jupiter returned no transaction for this wallet" +
        (unsignedReason ? ": " + unsignedReason.slice(0, 200) : "."),
      at: deps.now(),
    };
  let res;
  try {
    res = await deps.rpc("simulateTransaction", [
      transaction,
      {
        encoding: "base64",
        sigVerify: false,
        replaceRecentBlockhash: true,
        commitment: "confirmed",
        innerInstructions: true,
        accounts: { encoding: "base64", addresses: [source] },
      },
    ]);
  } catch (e) {
    return {
      status: "unavailable" as const,
      reason: e instanceof Error ? e.message : "Simulation unavailable.",
      at: deps.now(),
    };
  }
  const v = res?.value;
  const at = deps.now();
  if (!v || typeof v !== "object")
    return {
      status: "unavailable" as const,
      reason: "The simulation returned no result.",
      at,
    };
  if (v.err !== null && v.err !== undefined)
    return {
      status: "failed" as const,
      reason: JSON.stringify(v.err).slice(0, 200),
      logs: (Array.isArray(v.logs) ? v.logs : [])
        .filter((l: unknown) => typeof l === "string")
        .slice(-3)
        .map((l: string) => l.slice(0, 200)),
      at,
    };
  const after = v.accounts?.[0],
    data =
      after && Array.isArray(after.data) && typeof after.data[0] === "string"
        ? Buffer.from(after.data[0], "base64")
        : null;
  const sourceAfter =
    after === null
      ? "0"
      : data && data.length >= 72
        ? String(data.readBigUInt64LE(64))
        : null;
  if (sourceAfter === null)
    return {
      status: "unavailable" as const,
      reason:
        "The simulation passed but could not confirm the token account empties.",
      at,
    };
  if (sourceAfter !== "0")
    return {
      status: "failed" as const,
      reason: "The simulated sale did not empty the token account.",
      logs: [],
      at,
    };
  const pre = v.preBalances?.[0],
    post = v.postBalances?.[0];
  const holderChange =
    Number.isSafeInteger(pre) && Number.isSafeInteger(post)
      ? BigInt(post) - BigInt(pre)
      : null;
  let others: Awaited<ReturnType<typeof otherAccounts>> | null = null,
    unresolved: string | null = null;
  if (holderChange !== null) {
    try {
      others = await otherAccounts(
        deps,
        tx,
        wallet,
        source,
        v.preBalances,
        v.postBalances,
        v.innerInstructions,
        res?.context?.slot,
        after === null ? tokenProgram : undefined,
      );
    } catch (e) {
      if (!(e instanceof Unresolved)) throw e;
      unresolved = e.message;
    }
  }
  return {
    status: "passed" as const,
    solChangeLamports: holderChange === null ? null : String(holderChange),
    // Accounts other than the holder's and the source that this swap closes (refunding the holder)
    // or opens (funded by the holder and closable by the holder). Neither is value from selling
    // this token, so they are reported apart and kept out of the sale figure. Left out when there
    // are none. When the accounts cannot be attributed, no sale figure is given at all.
    ...(unresolved !== null
      ? { accountsUnresolved: true as const, accountsReason: unresolved }
      : {}),
    ...(holderChange !== null && others && (others.refund > 0n || others.deposit > 0n)
      ? {
          otherAccountsRefundLamports: String(others.refund),
          otherAccountsDepositLamports: String(others.deposit),
          saleSolChangeLamports: String(holderChange - others.refund + others.deposit),
          ...(others.refund > 0n && others.refundIsPumpAccumulator
            ? { otherAccountsRefundPump: true as const }
            : {}),
        }
      : {}),
    feeLamports: known(v.fee) ? String(v.fee) : null,
    sourceAfter,
    ...(after === null ? { sourceClosed: true, closeDestination: others?.closeDestination ?? null } : {}),
    ...(others?.operations.length ? { accountOperations: others.operations } : {}),
    unitsConsumed: Number.isSafeInteger(v.unitsConsumed)
      ? (v.unitsConsumed as number)
      : null,
    at,
  };
}

// The transaction's full account list in the order of the simulation's balance arrays: static
// keys, then the lookup-table addresses (writable, then read-only). The tables are read at or
// after the slot of the simulation, must be owned by the address lookup table program, and the
// result must be exactly as long as the balance arrays. Anything else is unresolved.
async function resolvedKeys(
  deps: Pick<ExitDeps, "rpc">,
  tx: VersionedTransaction,
  slot: unknown,
  count: number,
) {
  const keys = tx.message.staticAccountKeys.map((k) => k.toBase58());
  const lookups = tx.message.addressTableLookups;
  if (lookups.length) {
    let read: any;
    try {
      read = (
        await deps.rpc("getMultipleAccounts", [
          lookups.map((l) => l.accountKey.toBase58()),
          {
            encoding: "base64",
            commitment: "confirmed",
            ...(Number.isSafeInteger(slot) ? { minContextSlot: slot } : {}),
          },
        ])
      )?.value;
    } catch {
      throw new Unresolved("An address lookup table could not be read.");
    }
    if (!Array.isArray(read) || read.length !== lookups.length)
      throw new Unresolved("An address lookup table could not be read.");
    const table = (i: number, offsets: number[]) => {
      const d = read[i]?.data;
      if (
        read[i]?.owner !== ALT_PROGRAM ||
        !Array.isArray(d) ||
        typeof d[0] !== "string"
      )
        throw new Unresolved("An address lookup table was not valid.");
      const b = Buffer.from(d[0], "base64");
      return offsets.map((o) => {
        if (b.length < 56 + (o + 1) * 32)
          throw new Unresolved("An address lookup table entry was out of range.");
        return new PublicKey(b.subarray(56 + o * 32, 56 + (o + 1) * 32)).toBase58();
      });
    };
    for (const [i, l] of lookups.entries()) keys.push(...table(i, l.writableIndexes));
    for (const [i, l] of lookups.entries()) keys.push(...table(i, l.readonlyIndexes));
  }
  if (keys.length !== count)
    throw new Unresolved("The transaction's accounts did not match the simulation's.");
  return keys;
}

// Lamports that move through accounts other than the holder (index 0) and the source:
//  refund: an account closed in this transaction whose balance went to the holder (a token
//    CloseAccount to the holder, pump.fun's own accumulator close, or another program close that
//    names the holder and whose lamports no other account received in full).
//  deposit: an account opened and left funded by this swap, counted only when the holder paid for
//    it and can close it (the holder's own non-wSOL token account, or pump.fun's volume
//    accumulator for this wallet). Any other opened account stays a cost.
// An account made and closed inside the same transaction, or one that only changes balance
// (a pool or vault), contributes nothing. Throws Unresolved when they cannot be attributed.
async function otherAccounts(
  deps: Pick<ExitDeps, "rpc">,
  tx: VersionedTransaction | { keys: unknown[]; instructions: unknown },
  wallet: string,
  source: string,
  pre: unknown,
  post: unknown,
  inner: unknown,
  slot: unknown,
  closedProgram?: string,
) {
  if (!Array.isArray(pre) || !Array.isArray(post) || pre.length !== post.length)
    throw new Unresolved("The simulation did not report every account balance.");
  for (let i = 0; i < pre.length; i++)
    if (!Number.isSafeInteger(pre[i]) || !Number.isSafeInteger(post[i]) || pre[i] < 0 || post[i] < 0)
      throw new Unresolved("The simulation reported an invalid account balance.");
  // For finalized jsonParsed transactions, accountKeys already includes the lookup addresses
  // in balance order. Do not resolve a historical swap against today's lookup tables.
  const parsed = "keys" in tx;
  const keys = parsed ? tx.keys : await resolvedKeys(deps, tx, slot, pre.length);
  if (keys.length !== pre.length || !keys.every((k): k is string => typeof k === "string" && pubkey(k)))
    throw new Unresolved("The transaction did not identify every account.");
  const skip = keys.indexOf(source);
  if (keys[0] !== wallet || skip < 1)
    throw new Unresolved("The token account was not found among the transaction's accounts.");
  if (parsed && (!Array.isArray(inner) || !Array.isArray(tx.instructions)))
    throw new Unresolved("The finalized transaction did not report every instruction.");
  let listed: Ev[] | null = null;
  const events = () => {
    if (listed) return listed;
    if (!Array.isArray(inner))
      throw new Unresolved("The simulation did not report its inner instructions.");
    const out: Ev[] = [];
    const bad = () => new Unresolved("The simulation's instructions could not be read.");
    const key = (n: unknown) => {
      if (!Number.isInteger(n) || (n as number) < 0 || (n as number) >= keys.length) throw bad();
      return keys[n as number];
    };
    const data = (s: unknown) => {
      const d = typeof s === "string" ? fromBase58(s) : null;
      if (!d) throw bad();
      return d;
    };
    if (!parsed)
      for (const c of tx.message.compiledInstructions)
        decodeRaw(key(c.programIdIndex), c.accountKeyIndexes.map(key), Buffer.from(c.data), out);
    const groups = parsed ? [{ instructions: tx.instructions }, ...inner] : inner;
    for (const group of groups) {
      if (!Array.isArray(group?.instructions)) throw bad();
      for (const i of group.instructions) {
        if (i?.parsed && typeof i.programId === "string") decodeParsed(i.programId, i.parsed, out);
        else if (typeof i?.programId === "string" && Array.isArray(i.accounts))
          decodeRaw(i.programId, i.accounts.map(addr), data(i.data), out);
        else if (Array.isArray(i?.accounts))
          decodeRaw(key(i.programIdIndex), i.accounts.map(key), data(i.data), out);
        else throw bad();
      }
    }
    return (listed = out);
  };
  // Lamports the holder paid into an account: System CreateAccount, CreateAccountWithSeed, Transfer.
  const funded = (address: string) => {
    let total = 0n;
    for (const x of events())
      if (x.k === "fund" && x.from === wallet && x.to === address) total += x.lamports;
    return total;
  };
  // A token account the holder owns that no one else can close and that is not wrapped SOL.
  const holderTokenAccount = (address: string) => {
    const list = events();
    if (list.some((x) => x.k === "setAuthority" && x.account === address)) return false;
    return list.some(
      (x) => x.k === "init" && x.account === address && x.owner === wallet && x.mint !== SOL,
    );
  };
  const accumulator = pumpAccumulator(wallet);
  let closeDestination: string | null = null;
  if (closedProgram && pre[skip] > 0 && post[skip] === 0 && Array.isArray(inner)) {
    const closes = events().filter((x) => x.k === "close" && x.account === source);
    const close = closes[0];
    if (closes.length === 1 && close.k === "close" && close.program === closedProgram &&
      close.owner === wallet && pubkey(close.destination) && keys.includes(close.destination) && close.destination !== source)
      closeDestination = close.destination;
  }
  const operations: { kind: string; account: string; lamports: string }[] = [];
  let refund = 0n,
    deposit = 0n,
    pumpOnly = true;
  for (let i = 1; i < pre.length; i++) {
    if (i === skip) continue;
    const address = keys[i];
    if (pre[i] > 0 && post[i] === 0) {
      const list = events();
      const tokenCloses = list.filter((x) => x.k === "close" && x.account === address);
      let toHolder: boolean, pump = false;
      if (tokenCloses.length) {
        const [close] = tokenCloses;
        if (tokenCloses.length !== 1 || close.k !== "close" || !pubkey(close.destination))
          throw new Unresolved("A closed token account's refund destination could not be verified.");
        toHolder = close.destination === wallet;
      } else if (
        address === accumulator &&
        list.some((x) => x.k === "pumpClose" && x.user === wallet && x.account === address)
      )
        toHolder = pump = true;
      else if (parsed) {
        // A program merely listing both accounts is not proof of a refund on a receipt.
        const transfer = list.find((x) => x.k === "fund" && x.from === address && x.lamports === BigInt(pre[i]));
        if (transfer?.k !== "fund" || !pubkey(transfer.to))
          throw new Unresolved("A closed account's refund destination could not be verified.");
        toHolder = transfer.to === wallet;
      } else
        toHolder =
          list.some(
            (x) => x.k === "any" && x.accounts.includes(address) && x.accounts.includes(wallet),
          ) && !pre.some((p, j) => j !== 0 && j !== i && post[j] - p === pre[i]);
      if (toHolder) {
        operations.push({ kind: pump ? "pump.fun refund" : tokenCloses.length ? "Token account refund" : "Program refund", account: address, lamports: String(pre[i]) });
        refund += BigInt(pre[i]);
        if (!pump) pumpOnly = false;
      }
    } else if (pre[i] === 0 && post[i] > 0) {
      const paid = funded(address);
      if (paid === 0n) continue;
      if (address === accumulator || holderTokenAccount(address)) {
        const credit = paid < BigInt(post[i]) ? paid : BigInt(post[i]);
        operations.push({ kind: address === accumulator ? "pump.fun deposit" : "Token account deposit", account: address, lamports: String(credit) });
        deposit += credit;
      }
    }
  }
  return { refund, deposit, refundIsPumpAccumulator: refund > 0n && pumpOnly, operations, closeDestination };
}

// The live comparison for any public address, without a wallet. The response carries the terms,
// the simulation and the market view, never the transaction itself.
export async function exitPreview(
  { wallet, source }: { wallet: string; source: string },
  deps: ExitDeps,
) {
  const q = await quoteExit({ wallet, source }, deps, false);
  const [market, simulation] = await Promise.all([
    marketMark(deps, q.h, q.evidence.quote.outLamports),
    simulateSale(deps, wallet, source, q.h.tokenProgram, q.transaction, q.unsignedReason),
  ]);
  return { terms: q.evidence, market, simulation };
}

function soldExactBalance(
  tx: any,
  source: string,
  mint: string,
  amount: string,
) {
  const keys = [
    ...(tx.transaction?.message?.accountKeys ?? []).map(keyOf),
    ...(tx.meta?.loadedAddresses?.writable ?? []),
    ...(tx.meta?.loadedAddresses?.readonly ?? []),
  ];
  const index = keys.indexOf(source);
  const find = (list: unknown) =>
    Array.isArray(list)
      ? list.find((b: any) => b?.accountIndex === index && b?.mint === mint)
      : undefined;
  const before = find(tx.meta?.preTokenBalances),
    after = find(tx.meta?.postTokenBalances);
  return (
    index >= 0 &&
    before?.uiTokenAmount?.amount === amount &&
    (after === undefined || after?.uiTokenAmount?.amount === "0")
  );
}

// A missing account alone cannot establish closure. The same successful swap must contain
// the token close and the source account's lamports must actually have reached zero.
function swapClose(tx: any, source: string, wallet: string) {
  const keys = (tx.transaction?.message?.accountKeys ?? []).map(keyOf);
  const index = keys.indexOf(source);
  const before = tx.meta?.preTokenBalances?.find((b: any) => b?.accountIndex === index);
  const instructions = [
    ...(tx.transaction?.message?.instructions ?? []),
    ...(tx.meta?.innerInstructions ?? []).flatMap((i: any) => i.instructions ?? []),
  ];
  const closes = instructions.filter((i: any) =>
    [TOKEN, TOKEN22].includes(i?.programId) &&
    i.parsed?.type === "closeAccount" && i.parsed.info?.account === source,
  );
  const close = closes.length === 1 ? closes[0] : null;
  return index >= 0 && before?.owner === wallet && close &&
    (!before.programId || close.programId === before.programId) &&
    close.parsed.info.owner === wallet && pubkey(close.parsed.info.destination) &&
    known(tx.meta?.preBalances?.[index]) && tx.meta.preBalances[index] > 0 &&
    tx.meta?.postBalances?.[index] === 0 &&
    Array.isArray(tx.meta?.postTokenBalances) &&
    !tx.meta.postTokenBalances.some((b: any) => b?.accountIndex === index) && close
    ? close.parsed.info : null;
}

export async function exitReceipt(
  {
    wallet,
    source,
    evidence,
    swapSignature,
  }: { wallet: string; source: string; evidence: any; swapSignature: string },
  deps: ExitDeps,
) {
  if (!pubkey(wallet) || !pubkey(source))
    throw Error("Enter a valid wallet and token account address.");
  if (
    evidence?.schema !== "last-bid-exit/1" ||
    evidence.mode !== "mainnet-readonly" ||
    evidence.wallet !== wallet ||
    evidence.source !== source ||
    !pubkey(evidence.mint) ||
    !raw(evidence.amount)
  )
    throw Error("The sale evidence does not match this wallet and account.");
  if (!SIGNATURE.test(swapSignature)) throw Error("Invalid sale signature.");
  const tx = await deps.rpc("getTransaction", [
    swapSignature,
    {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
      encoding: "jsonParsed",
    },
  ]);
  if (!tx)
    throw Error(
      "The sale transaction was not found at confirmed commitment yet.",
    );
  if (tx.meta?.err !== null)
    throw Error("The sale transaction failed on chain.");
  if (keyOf(tx.transaction?.message?.accountKeys?.[0]) !== wallet ||
    (typeof tx.transaction.message.accountKeys[0] !== "string" && tx.transaction.message.accountKeys[0].signer !== true))
    throw Error("The sale transaction was not signed by this wallet.");
  if (!soldExactBalance(tx, source, evidence.mint, evidence.amount))
    throw Error(
      "The sale transaction did not sell the exact balance in the evidence.",
    );
  const closed = swapClose(tx, source, wallet);
  let h = null;
  if (!closed) {
    const keys = (tx.transaction?.message?.accountKeys ?? []).map(keyOf);
    if (tx.meta?.postBalances?.[keys.indexOf(source)] === 0)
      throw Error("The swap's source account close could not be verified.");
    h = await holding(deps, wallet, source);
    if (h.amount !== "0")
      throw Error("The token account still holds a balance. Close it only after the full sale lands.");
    if (h.mint !== evidence.mint || h.tokenProgram !== evidence.tokenProgram)
      throw Error("The token account no longer matches the sale evidence.");
  }
  const latest = (
    await deps.rpc("getLatestBlockhash", [{ commitment: "confirmed" }])
  )?.value;
  if (
    typeof latest?.blockhash !== "string" ||
    !Number.isSafeInteger(latest?.lastValidBlockHeight)
  )
    throw Error("Recent blockhash unavailable.");
  const evidenceHash = hash(evidence);
  const owner = new PublicKey(wallet),
    account = new PublicKey(source);
  const close = h ? new TransactionInstruction({
    programId: new PublicKey(h.tokenProgram),
    data: Buffer.from([9]),
    keys: [
      { pubkey: account, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
    ],
  }) : null;
  const memo = new TransactionInstruction({
    programId: new PublicKey(MEMO_PROGRAM),
    data: Buffer.from(
      "last-bid:exit:" + (closed ? "v2:" : "v1:") + evidenceHash + ":" + swapSignature + (closed ? ":" + source : ""),
      "utf8",
    ),
    keys: [{ pubkey: owner, isSigner: true, isWritable: false }],
  });
  // A v0 message, like the sale, so wallets sign it through the versioned path.
  const receipt = new VersionedTransaction(
    new TransactionMessage({
      payerKey: owner,
      recentBlockhash: latest.blockhash,
      instructions: close ? [close, memo] : [memo],
    }).compileToV0Message(),
  );
  return {
    base64: Buffer.from(receipt.serialize()).toString("base64"),
    evidenceHash,
    blockhash: latest.blockhash as string,
    lastValidBlockHeight: latest.lastValidBlockHeight as number,
    tokenProgram: h?.tokenProgram ?? evidence.tokenProgram,
    ...(closed ? { closeStatus: "closed-by-swap" as const, closeDestination: closed.destination as string } : {}),
  };
}

// Lookup outcomes the receipt route must tell apart: not finalized yet, a different kind of
// transaction, or a Last Bid exit receipt that fails its checks.
export class ExitLookupError extends Error {
  readonly code: "pending" | "other" | "invalid";
  constructor(message: string, code: "pending" | "other" | "invalid") {
    super(message);
    this.code = code;
  }
}
export async function burnOrder(
  { wallet, source }: { wallet: string; source: string },
  deps: ExitDeps,
) {
  if (!pubkey(wallet) || !pubkey(source))
    throw Error("Enter a valid wallet and token account address.");
  const h = await holding(deps, wallet, source);
  if (h.amount === "0") throw Error("This token account is empty.");
  const quotedAt = deps.now();
  const url =
    "https://api.jup.ag/swap/v2/order?" +
    new URLSearchParams({
      inputMint: h.mint,
      outputMint: SOL,
      amount: h.amount,
      taker: wallet,
      excludeRouters: "jupiterz",
    });
  let quote:
    | {
        venue: "jupiter";
        status: "quoted";
        url: string;
        requestId: string | null;
        router: string | null;
        outLamports: string;
        minOutLamports: string | null;
        networkFeeLamports: string;
        feesComplete: boolean;
        at: string;
      }
    | {
        venue: "jupiter";
        status: "no-buyer" | "quote-unavailable";
        url: string;
        outLamports: null;
        minOutLamports: null;
        networkFeeLamports: null;
        feesComplete: false;
        at: string;
      };
  try {
    const { status, payload: p } = await deps.fetchJson(
      url,
      deps.jupiterHeaders ?? {},
    );
    if ([200, 400].includes(status) && ROUTE_CODES.includes(p?.errorCode)) {
      quote = {
        venue: "jupiter",
        status: "no-buyer",
        url,
        outLamports: null,
        minOutLamports: null,
        networkFeeLamports: null,
        feesComplete: false,
        at: quotedAt,
      };
    } else if (
      status === 200 &&
      p?.inputMint === h.mint &&
      p?.outputMint === SOL &&
      p?.inAmount === h.amount &&
      p?.taker === wallet &&
      !(typeof p?.signatureFeePayer === "string" && p.signatureFeePayer !== wallet) &&
      raw(p?.outAmount)
    ) {
      const charges = (
        [
          ["signature", p.signatureFeeLamports, p.signatureFeePayer],
          ["priority", p.prioritizationFeeLamports, p.prioritizationFeePayer],
          ["rent", p.rentFeeLamports, p.rentFeePayer],
        ] as const
      ).map(([kind, lamports, payer]) => ({
        kind,
        lamports: known(lamports) ? String(lamports) : null,
        payer: typeof payer === "string" ? payer : null,
      }));
      const networkFeeLamports = String(
        charges
          .filter((c) => c.payer === null || c.payer === wallet)
          .reduce((sum, c) => sum + fee(Number(c.lamports)), 0n),
      );
      quote = {
        venue: "jupiter",
        status: "quoted",
        url,
        requestId: typeof p.requestId === "string" ? p.requestId : null,
        router: typeof p.router === "string" ? p.router : null,
        outLamports: p.outAmount as string,
        minOutLamports: raw(p.otherAmountThreshold) ? (p.otherAmountThreshold as string) : null,
        networkFeeLamports,
        feesComplete: charges.every(
          (c) => c.lamports !== null && (c.lamports === "0" || c.payer !== null),
        ),
        at: quotedAt,
      };
    } else {
      quote = {
        venue: "jupiter",
        status: "quote-unavailable",
        url,
        outLamports: null,
        minOutLamports: null,
        networkFeeLamports: null,
        feesComplete: false,
        at: quotedAt,
      };
    }
  } catch {
    quote = {
      venue: "jupiter",
      status: "quote-unavailable",
      url,
      outLamports: null,
      minOutLamports: null,
      networkFeeLamports: null,
      feesComplete: false,
      at: quotedAt,
    };
  }
  const [market, latest] = await Promise.all([
    marketMark(deps, h, quote.outLamports ?? "0"),
    deps.rpc("getLatestBlockhash", [{ commitment: "confirmed" }]),
  ]);
  const blockhash = latest?.value?.blockhash;
  const lastValidBlockHeight = latest?.value?.lastValidBlockHeight;
  if (typeof blockhash !== "string" || !Number.isSafeInteger(lastValidBlockHeight))
    throw Error("Recent blockhash unavailable.");
  const evidence = {
    schema: "last-bid-burn/1",
    mode: "mainnet-readonly",
    wallet,
    source,
    mint: h.mint,
    amount: h.amount,
    decimals: h.decimals,
    tokenProgram: h.tokenProgram,
    accountDepositLamports: h.lamports,
    burnFeeLamports: BASE_FEE_LAMPORTS,
    quote,
    market,
    at: quotedAt,
  };
  const evidenceHash = hash(evidence);
  const owner = new PublicKey(wallet),
    account = new PublicKey(source),
    mintKey = new PublicKey(h.mint),
    tokenProgramId = new PublicKey(h.tokenProgram);
  const burnData = Buffer.alloc(9);
  burnData[0] = 8;
  burnData.writeBigUInt64LE(BigInt(h.amount), 1);
  const burnIx = new TransactionInstruction({
    programId: tokenProgramId,
    data: burnData,
    keys: [
      { pubkey: account, isSigner: false, isWritable: true },
      { pubkey: mintKey, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
    ],
  });
  const closeIx = new TransactionInstruction({
    programId: tokenProgramId,
    data: Buffer.from([9]),
    keys: [
      { pubkey: account, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
    ],
  });
  const memoIx = new TransactionInstruction({
    programId: new PublicKey(MEMO_PROGRAM),
    data: Buffer.from("last-bid:burn:v1:" + evidenceHash + ":" + source, "utf8"),
    keys: [{ pubkey: owner, isSigner: true, isWritable: false }],
  });
  const tx = new VersionedTransaction(
    new TransactionMessage({
      payerKey: owner,
      recentBlockhash: blockhash,
      instructions: [burnIx, closeIx, memoIx],
    }).compileToV0Message(),
  );
  return {
    base64: Buffer.from(tx.serialize()).toString("base64"),
    evidence,
    evidenceHash,
    blockhash,
    lastValidBlockHeight: lastValidBlockHeight as number,
    tokenProgram: h.tokenProgram,
    mint: h.mint,
    amount: h.amount,
    decimals: h.decimals,
    accountDepositLamports: h.lamports,
    burnFeeLamports: BASE_FEE_LAMPORTS,
    market,
    quote,
  };
}

const RECEIPT_MEMO = /^last-bid:exit:(v1|v2):([a-f0-9]{64}):([1-9A-HJ-NP-Za-km-z]{64,88})(?::([1-9A-HJ-NP-Za-km-z]{32,44}))?$/;
const BURN_MEMO = /^last-bid:burn:v1:([a-f0-9]{64}):([1-9A-HJ-NP-Za-km-z]{32,44})$/;
const MEMO_IN_SIG = /last-bid:(?:exit:(?:v1|v2):[a-f0-9]{64}:[1-9A-HJ-NP-Za-km-z]{64,88}(?::[1-9A-HJ-NP-Za-km-z]{32,44})?|burn:v1:[a-f0-9]{64}:[1-9A-HJ-NP-Za-km-z]{32,44})/;
const MAX_SIG_PAGES = 10;
const SIG_PAGE_SIZE = 1000;
const MAX_YEAR_CANDIDATES = 100;
const MAX_YEAR_RECORDS = 50;

export async function discoverWalletYearRecords(
  { wallet, year }: { wallet: string; year: number },
  deps: Pick<ExitDeps, "rpc">,
  signal?: AbortSignal,
) {
  if (!pubkey(wallet)) throw Error("Enter a valid Solana wallet address.");
  if (!Number.isInteger(year) || year < 2020 || year > 2100)
    throw Error("Enter a valid calendar year (2020 to 2100).");
  const yearStart = Math.floor(Date.UTC(year, 0, 1) / 1000);
  const yearEnd = Math.floor(Date.UTC(year + 1, 0, 1) / 1000);
  const candidates = new Set<string>();
  const disposals = new Set<string>();
  const cursors = new Set<string>();
  const records: { signature: string; blockTime: number; kind: "jupiter-exit" | "last-bid-burn" }[] = [];
  const unresolvedCandidates: { signature: string; reason: "unavailable" | "missing-disposal-time" }[] = [];
  const interrupted = "The wallet history search was interrupted. Some records may be missing.";
  let before: string | undefined;
  let scannedSignatures = 0;
  let pagesScanned = 0;
  let reachedHistoryEnd = false;
  let coverageStop: string | null = null;
  search: for (let p = 0; p < MAX_SIG_PAGES; p++) {
    if (signal?.aborted) {
      coverageStop = interrupted;
      break;
    }
    const page = await deps.rpc("getSignaturesForAddress", [
      wallet,
      { limit: SIG_PAGE_SIZE, commitment: "finalized", ...(before ? { before } : {}) },
    ]).catch(() => null);
    if (!Array.isArray(page) || page.length > SIG_PAGE_SIZE) {
      if (!pagesScanned && !signal?.aborted) throw Error("Could not read wallet transaction history.");
      coverageStop = signal?.aborted ? interrupted : "More wallet history was unavailable. Try again to check for additional records.";
      break;
    }
    const lastSig = page.at(-1)?.signature;
    if (page.length && typeof lastSig === "string" && cursors.has(lastSig)) {
      coverageStop = "The wallet history provider repeated a page cursor. Earlier transactions may be missing.";
      break;
    }
    pagesScanned++;
    let reachedBeforeYear = false;
    for (const row of page) {
      if (signal?.aborted) {
        coverageStop = interrupted;
        break search;
      }
      scannedSignatures++;
      const sig = row?.signature;
      if (typeof sig !== "string" || !SIGNATURE.test(sig)) continue;
      if (Number.isSafeInteger(row.blockTime) && row.blockTime < yearStart) {
        reachedBeforeYear = true;
        continue;
      }
      if (row.err !== null || typeof row.memo !== "string" || !MEMO_IN_SIG.test(row.memo) || candidates.has(sig)) continue;
      if (candidates.size >= MAX_YEAR_CANDIDATES) {
        coverageStop = `Stopped after checking ${MAX_YEAR_CANDIDATES} receipt candidates. Earlier transactions may be missing.`;
        break search;
      }
      candidates.add(sig);
      let record;
      try {
        record = await exitRecord(sig, deps);
      } catch (error) {
        if (!(error instanceof ExitLookupError) || error.code !== "other")
          unresolvedCandidates.push({ signature: sig, reason: "unavailable" });
        continue;
      }
      if (record.wallet !== wallet) continue;
      const disposalAt = record.kind === "jupiter-exit" ? record.swap.at : record.burn.at;
      if (!disposalAt) {
        unresolvedCandidates.push({ signature: sig, reason: "missing-disposal-time" });
        continue;
      }
      const blockTime = Date.parse(disposalAt) / 1000;
      const disposalSignature = record.kind === "jupiter-exit" ? record.swapSignature : sig;
      if (blockTime < yearStart || blockTime >= yearEnd || disposals.has(disposalSignature)) continue;
      disposals.add(disposalSignature);
      records.push({ signature: sig, blockTime, kind: record.kind });
      if (records.length >= MAX_YEAR_RECORDS) {
        coverageStop = `Stopped at ${MAX_YEAR_RECORDS} records (the packet limit). Export these or paste remaining signatures manually.`;
        break search;
      }
    }
    if (reachedBeforeYear || page.length < SIG_PAGE_SIZE) {
      reachedHistoryEnd = true;
      break;
    }
    if (typeof lastSig !== "string" || !SIGNATURE.test(lastSig)) {
      coverageStop = "The wallet history provider did not return a valid page cursor. Earlier transactions may be missing.";
      break;
    }
    before = lastSig;
    cursors.add(lastSig);
  }
  if (!reachedHistoryEnd && !coverageStop)
    coverageStop = `Stopped after ${MAX_SIG_PAGES} wallet history pages. Earlier transactions may be missing.`;
  const unresolvedCount = unresolvedCandidates.length;
  const unresolvedNote = unresolvedCount === 0 ? null : unresolvedCount === 1
    ? "1 receipt candidate could not be verified for this year."
    : `${unresolvedCount} receipt candidates could not be verified for this year.`;
  const truncatedReason = [coverageStop, unresolvedNote].filter(Boolean).join(" ") || null;
  return {
    wallet,
    year,
    signatures: records.map((r) => r.signature),
    records,
    scannedSignatures,
    pagesScanned,
    truncated: truncatedReason !== null,
    truncatedReason,
    unresolvedCandidates,
  };
}
const keyOf = (k: any) => (typeof k === "string" ? k : k?.pubkey);
function solChange(tx: any) {
  const before = tx.meta?.preBalances?.[0],
    after = tx.meta?.postBalances?.[0];
  if (!known(before) || !known(after))
    throw new ExitLookupError(
      "The transaction balances could not be read.",
      "invalid",
    );
  if (!known(tx.meta?.fee))
    throw new ExitLookupError("The transaction fee could not be read.", "invalid");
  const date = new Date(known(tx.blockTime) ? tx.blockTime * 1000 : NaN);
  return {
    feeLamports: String(tx.meta.fee),
    solChangeLamports: String(BigInt(after) - BigInt(before)),
    at: Number.isFinite(date.getTime()) ? date.toISOString() : null,
  };
}

// A positive wallet balance is not a sale. Trace the exact source debit and the wallet's SOL
// payment to the same supported router invocation. The receipt and quote do not prove either.
// A router may take its route fee out of the wallet's temporary wrapped-SOL account before the
// unwrap. Proceeds are then the payment less those fees, which is what the close paid the wallet.
function finalizedSaleOutput(tx: any, keys: unknown[], wallet: string, source: string, mint: string, amount: string) {
  const top = tx.transaction?.message?.instructions, inner = tx.meta?.innerInstructions;
  const pre = tx.meta?.preBalances, post = tx.meta?.postBalances;
  if (!Array.isArray(top) || !Array.isArray(inner) || !Array.isArray(pre) || !Array.isArray(post) ||
    keys.length !== pre.length || keys.length !== post.length) return null;
  const tokenProgram = (id: unknown) => id === TOKEN || id === TOKEN22;
  const transfersToken = (i: any) => tokenProgram(i?.programId) &&
    (i.parsed?.type === "transfer" || i.parsed?.type === "transferChecked" || i.parsed?.type === "transferCheckedWithFee");
  const tokenAmount = (info: any) => info?.tokenAmount?.amount ?? info?.amount;
  const all = top.flatMap((ix, index) => [ix, ...inner.filter(g => g?.index === index && Array.isArray(g.instructions)).flatMap(g => g.instructions)]);
  // Returns the route fees the holder paid out of the wrapped account, or null when the account is not
  // the wallet's own wrapped-SOL account, closed to the wallet after this payment.
  const wrappedClosesToWallet = (account: string, payment: any, route: any[]): bigint | null => {
    const index = keys.indexOf(account);
    if (index < 1 || !known(pre[index]) || post[index] !== 0) return null;
    const inits = all.filter(i => i?.programId === TOKEN &&
      ["initializeAccount", "initializeAccount2", "initializeAccount3"].includes(i.parsed?.type) && i.parsed.info?.account === account);
    const closes = all.filter(i => i?.programId === TOKEN && i.parsed?.type === "closeAccount" && i.parsed.info?.account === account);
    const before = Array.isArray(tx.meta.preTokenBalances) ? tx.meta.preTokenBalances.find((b: any) => b?.accountIndex === index) : null;
    const walletNative = pre[index] === 0 ? inits.length === 1 && inits[0].parsed.info.owner === wallet &&
      inits[0].parsed.info.mint === SOL && all.indexOf(inits[0]) < all.indexOf(payment) :
      inits.length === 0 && before?.owner === wallet && before.mint === SOL && before.programId === TOKEN;
    if (!walletNative || closes.length !== 1 || closes[0].parsed.info.destination !== wallet ||
      all.indexOf(payment) >= all.indexOf(closes[0])) return null;
    const leaving = all.filter(i => i?.programId === TOKEN && (transfersToken(i) || i.parsed?.type === "setAuthority") &&
      (i.parsed.info?.source === account || i.parsed.info?.account === account));
    let fees = 0n;
    for (const i of leaving) {
      const info = i.parsed.info;
      // Only a wrapped-SOL transfer the holder authorised inside the same route, after the payment
      // and before the unwrap, counts as a route fee. Anything else leaves the proceeds unverified.
      if (!transfersToken(i) || !route.includes(i) || info.source !== account || info.authority !== wallet ||
        !(info.mint === undefined || info.mint === SOL) || !raw(tokenAmount(info)) || !pubkey(info.destination) ||
        info.destination === account || all.indexOf(i) <= all.indexOf(payment) || all.indexOf(i) >= all.indexOf(closes[0]))
        return null;
      fees += BigInt(tokenAmount(info));
    }
    return fees;
  };
  const verified = [];
  for (const [index, ix] of top.entries()) {
    if (!SWAP_ROUTERS.has(ix?.programId)) continue;
    const groups = inner.filter(g => g?.index === index);
    if (groups.length !== 1 || !Array.isArray(groups[0].instructions)) continue;
    let sold = 0n;
    const payments: bigint[] = [];
    for (const i of groups[0].instructions) {
      const info = i?.parsed?.info;
      if (transfersToken(i) && info?.source === source && info.authority === wallet &&
        (info.mint === undefined || info.mint === mint) && raw(tokenAmount(info))) {
        sold += BigInt(tokenAmount(info));
      } else if (i?.programId === SYSTEM_PROGRAM && i.parsed?.type === "transfer" && info?.destination === wallet &&
        info.source !== wallet && info.source !== source && pubkey(info.source) &&
        pre[keys.indexOf(info.source)] > 0 && post[keys.indexOf(info.source)] > 0 && (known(info.lamports) || raw(info.lamports))) {
        payments.push(BigInt(info.lamports));
      } else if (i?.programId === TOKEN && transfersToken(i) && info?.source !== source &&
        (info?.mint === undefined || info.mint === SOL) && raw(tokenAmount(info)) && pubkey(info?.destination)) {
        const routeFees = wrappedClosesToWallet(info.destination, i, groups[0].instructions);
        if (routeFees !== null) payments.push(BigInt(tokenAmount(info)) - routeFees);
      }
    }
    if (sold === BigInt(amount) && payments.length === 1 && payments[0] > 0n && raw(String(payments[0])))
      verified.push({ proceeds: String(payments[0]), routerProgram: ix.programId as string });
  }
  return verified.length === 1 ? verified[0] : null;
}

// Reopen a finished exit from its closing receipt alone: read the memo, the close and the
// referenced swap at finalized commitment, and report what the holder's SOL balance did.
export async function exitRecord(signature: string, deps: Pick<ExitDeps, "rpc">) {
  if (!SIGNATURE.test(signature))
    throw new ExitLookupError("Invalid receipt signature.", "invalid");
  const read = async (s: string) => {
    const tx = await deps.rpc("getTransaction", [
      s,
      {
        commitment: "finalized",
        maxSupportedTransactionVersion: 0,
        encoding: "jsonParsed",
      },
    ]);
    if (!tx)
      throw new ExitLookupError(
        "This transaction is not finalized on mainnet yet, or the signature is not on mainnet.",
        "pending",
      );
    if (tx.meta?.err !== null)
      throw new ExitLookupError("This transaction failed on chain.", "invalid");
    const signatures = tx.transaction?.signatures;
    if (signatures !== undefined && (!Array.isArray(signatures) || signatures[0] !== s))
      throw new ExitLookupError("The transaction did not match the requested signature.", "invalid");
    return tx;
  };
  const close = await read(signature);
  const instructions: any[] = close.transaction?.message?.instructions ?? [];
  const memo = instructions.find(
    (i) => i?.programId === MEMO_PROGRAM && typeof i.parsed === "string",
  )?.parsed;
  const m = RECEIPT_MEMO.exec(memo ?? "");
  if (!m) {
    const b = BURN_MEMO.exec(memo ?? "");
    if (!b)
      throw new ExitLookupError(
        "This is not a Last Bid exit receipt. Paste the signature of the closing receipt, not the sale.",
        "other",
      );
    const [, evidenceHash, memoSource] = b;
    const signer = close.transaction.message.accountKeys?.[0];
    const wallet = keyOf(signer);
    if (!pubkey(memoSource) || !pubkey(wallet) || signer?.signer !== true)
      throw new ExitLookupError("The burn receipt format is invalid.", "invalid");
    const nonOverhead = instructions.filter((i) => !walletOverhead(i?.programId));
    const burnIx = nonOverhead.find(
      (i) =>
        [TOKEN, TOKEN22].includes(i?.programId) &&
        (i.parsed?.type === "burn" || i.parsed?.type === "burnChecked"),
    );
    const shutIx = nonOverhead.find(
      (i) =>
        [TOKEN, TOKEN22].includes(i?.programId) &&
        i.parsed?.type === "closeAccount",
    );
    const burnInfo = burnIx?.parsed?.info;
    const shutInfo = shutIx?.parsed?.info;
    if (
      nonOverhead.length !== 3 ||
      !burnIx ||
      !shutIx ||
      burnIx.programId !== shutIx.programId ||
      burnInfo?.account !== memoSource ||
      burnInfo?.authority !== wallet ||
      shutInfo?.account !== memoSource ||
      shutInfo?.owner !== wallet ||
      shutInfo?.destination !== wallet
    )
      throw new ExitLookupError("The burn receipt did not burn and close the holder's own token account.", "invalid");
    const keys: unknown[] = (close.transaction?.message?.accountKeys ?? []).map(keyOf);
    const index = keys.indexOf(memoSource);
    const find = (list: unknown) =>
      Array.isArray(list) ? list.find((x: any) => x?.accountIndex === index) : undefined;
    const before = find(close.meta?.preTokenBalances),
      after = find(close.meta?.postTokenBalances);
    if (
      index < 0 ||
      !raw(before?.uiTokenAmount?.amount) ||
      before.uiTokenAmount.amount === "0" ||
      !pubkey(before.mint) ||
      (before.owner !== undefined && before.owner !== wallet) ||
      !(after === undefined || after?.uiTokenAmount?.amount === "0") ||
      !known(close.meta?.preBalances?.[index]) ||
      close.meta.preBalances[index] <= 0 ||
      close.meta?.postBalances?.[index] !== 0
    )
      throw new ExitLookupError("The burn receipt did not burn the full balance and close the account.", "invalid");
    const c = solChange(close);
    return {
      kind: "last-bid-burn" as const,
      cluster: "mainnet-beta" as const,
      signature,
      wallet: wallet as string,
      source: memoSource,
      mint: before.mint as string,
      amount: before.uiTokenAmount.amount as string,
      ...(Number.isInteger(before.uiTokenAmount.decimals) ? { decimals: before.uiTokenAmount.decimals as number } : {}),
      evidenceHash,
      depositReturnedLamports: String(close.meta.preBalances[index]),
      burn: c,
      netSolChangeLamports: c.solChangeLamports,
    };
  }
  const [, version, evidenceHash, swapSignature, memoSource] = m;
  const closedBySwap = version === "v2";
  const closeInstructions = instructions.filter((i) => !walletOverhead(i?.programId));
  if (signature === swapSignature || closeInstructions.length !== (closedBySwap ? 1 : 2) ||
    (closedBySwap ? !pubkey(memoSource) : memoSource !== undefined))
    throw new ExitLookupError("The receipt close format is invalid.", "invalid");
  const signer = close.transaction.message.accountKeys?.[0];
  const wallet = keyOf(signer);
  const shut = instructions.find(
    (i) =>
      [TOKEN, TOKEN22].includes(i?.programId) &&
      i.parsed?.type === "closeAccount",
  )?.parsed?.info;
  if (
    !pubkey(wallet) ||
    signer?.signer !== true ||
    (!closedBySwap && (!shut || !pubkey(shut.account) || shut.owner !== wallet || shut.destination !== wallet))
  )
    throw new ExitLookupError("The receipt does not close the holder's own token account.", "invalid");
  const swap = await read(swapSignature);
  if (known(swap.slot) && known(close.slot) && swap.slot > close.slot)
    throw new ExitLookupError("The receipt predates the referenced swap.", "invalid");
  const keys: unknown[] = (swap.transaction?.message?.accountKeys ?? []).map(
    keyOf,
  );
  if (keys[0] !== wallet || swap.transaction.message.accountKeys[0]?.signer !== true)
    throw new ExitLookupError("The sale was not signed by the receipt wallet.", "invalid");
  const source = closedBySwap ? memoSource : shut.account;
  const closed = closedBySwap ? swapClose(swap, source, wallet) : null;
  if (closedBySwap && !closed)
    throw new ExitLookupError("The swap did not prove the source account close.", "invalid");
  const index = keys.indexOf(source);
  const find = (list: unknown) =>
    Array.isArray(list)
      ? list.find((b: any) => b?.accountIndex === index)
      : undefined;
  const before = find(swap.meta?.preTokenBalances),
    after = find(swap.meta?.postTokenBalances);
  if (
    index < 0 ||
    !raw(before?.uiTokenAmount?.amount) ||
    before.uiTokenAmount.amount === "0" ||
    !pubkey(before.mint) ||
    (before.owner !== undefined && before.owner !== wallet) ||
    !(after === undefined || after?.uiTokenAmount?.amount === "0")
  )
    throw new ExitLookupError("The sale did not sell the full balance of the closed account.", "invalid");
  const s = solChange(swap),
    c = solChange(close);
  const closeIndex = (close.transaction.message.accountKeys ?? []).map(keyOf).indexOf(source);
  const beforeClose = close.meta?.preBalances?.[closeIndex], afterClose = close.meta?.postBalances?.[closeIndex];
  if (!closedBySwap && (closeIndex < 1 || (known(afterClose) && afterClose !== 0)))
    throw new ExitLookupError("The receipt did not close the specified token account.", "invalid");
  const receiptDeposit = closedBySwap ? "0" : known(beforeClose) && afterClose === 0 ? String(beforeClose) : null;
  const sourceEnded = closedBySwap ? closed !== null : after?.owner === wallet && after.mint === before.mint && after.uiTokenAmount?.amount === "0";
  const saleOutput = before.owner === wallet && sourceEnded
    ? finalizedSaleOutput(swap, keys, wallet, source, before.mint, before.uiTokenAmount.amount) : null;
  let others = null;
  try {
    others = await otherAccounts(
      deps, { keys, instructions: swap.transaction.message.instructions }, wallet, source,
      swap.meta.preBalances, swap.meta.postBalances, swap.meta.innerInstructions, swap.slot,
    );
  } catch (e) {
    // A partial historical RPC response still proves the wallet change, not the sale amount.
    if (!(e instanceof Unresolved)) throw e;
  }
  return {
    kind: "jupiter-exit" as const,
    cluster: "mainnet-beta" as const,
    signature,
    swapSignature,
    wallet: wallet as string,
    source: source as string,
    ...(closed ? { closeStatus: "closed-by-swap" as const, closeDestination: closed.destination as string } : {}),
    mint: before.mint as string,
    amount: before.uiTokenAmount.amount as string,
    ...(Number.isInteger(before.uiTokenAmount.decimals) ? { decimals: before.uiTokenAmount.decimals as number } : {}),
    evidenceHash,
    swap: {
      ...s,
      proceedsLamports: saleOutput?.proceeds ?? null,
      routerProgram: saleOutput?.routerProgram ?? null,
      otherRefundLamports: others ? String(others.refund) : null,
      otherRefundPump: others?.refundIsPumpAccumulator ?? false,
      otherDepositLamports: others ? String(others.deposit) : null,
      ...(closed ? { sourceDepositLamports: String(swap.meta.preBalances[index]) } : {}),
    },
    close: { ...c, sourceDepositLamports: receiptDeposit },
    netSolChangeLamports: String(
      BigInt(s.solChangeLamports) + BigInt(c.solChangeLamports),
    ),
  };
}

type ReceiptEvidenceScope = {
  kind: "jupiter-exit" | "last-bid-burn";
  evidenceHash: string;
  wallet: string;
  source: string;
  mint: string;
  amount: string;
  swapSignature?: string;
};

// A matching, scoped archive record identifies the committed quote. An exact match with the
// finalized message is stronger, and is only possible for orders that recorded a message hash.
export async function verifyReceiptEvidence(record: ReceiptEvidenceScope, stored: unknown, deps: Pick<ExitDeps, "rpc">) {
  const sale = record.kind === "jupiter-exit";
  const order = stored && typeof stored === "object" ? stored as Record<string, unknown> : null;
  const quote = order?.quote as { venue?: unknown; messageHash?: unknown } | undefined;
  const scopeMatches = order?.schema === (sale ? "last-bid-exit/1" : "last-bid-burn/1") &&
    order.mode === "mainnet-readonly" && order.wallet === record.wallet && order.source === record.source &&
    order.mint === record.mint && order.amount === record.amount && (!sale || quote?.venue === "jupiter") &&
    hash(order) === record.evidenceHash;
  const evidence = scopeMatches ? order : null;
  if (!sale) return { evidence, orderMessageState: null };
  const expected = quote?.messageHash;
  if (!evidence || !record.swapSignature || typeof expected !== "string" || !/^[a-f0-9]{64}$/.test(expected))
    return { evidence, orderMessageState: "unbound" as const };
  try {
    const tx = await deps.rpc("getTransaction", [record.swapSignature, {
      commitment: "finalized", maxSupportedTransactionVersion: 0, encoding: "base64",
    }]);
    if (tx?.meta?.err === null && Array.isArray(tx.transaction) && typeof tx.transaction[0] === "string" && tx.transaction[1] === "base64")
      return { evidence, orderMessageState: transactionMessageHash(tx.transaction[0]) === expected ? "matched" as const : "different" as const };
  } catch {
    return { evidence, orderMessageState: "unavailable" as const };
  }
  return { evidence, orderMessageState: "unavailable" as const };
}
