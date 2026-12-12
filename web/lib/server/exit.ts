import {
  PublicKey,
  Transaction,
  TransactionInstruction,
  VersionedTransaction,
} from "@solana/web3.js";
import { hash, pubkey, raw, SOL, TOKEN, TOKEN22 } from "../../../src/core.ts";

// Exit through the open market: the holder sells the full balance on Jupiter, then closes the
// emptied account with a memo that anchors the evidence hash on chain. The server never signs.
export const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const ROUTE_CODES = ["NO_ROUTES_FOUND", "COULD_NOT_FIND_ANY_ROUTE"];
export class ExitNoRouteError extends Error {}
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
    simulateSale(deps, source, q.transaction, q.unsignedReason),
  ]);
  return {
    evidence: q.evidence,
    evidenceHash: hash(q.evidence),
    market,
    simulation,
    transaction: q.transaction as string,
    outLamports: q.evidence.quote.outLamports,
    networkFeeLamports: q.networkFeeLamports,
    accountDepositLamports: q.h.lamports,
  };
}

// Simulate the holder's own unsigned quote over read-only RPC. Signatures are not checked and
// the blockhash is replaced, so nothing here can be signed or sent.
async function simulateSale(
  deps: ExitDeps,
  source: string,
  transaction: string | null,
  unsignedReason: string | null,
) {
  if (!transaction)
    return {
      status: "unavailable" as const,
      reason:
        "Jupiter returned no transaction for this wallet" +
        (unsignedReason ? ": " + unsignedReason.slice(0, 200) : "."),
      at: deps.now(),
    };
  let v;
  try {
    v = (
      await deps.rpc("simulateTransaction", [
        transaction,
        {
          encoding: "base64",
          sigVerify: false,
          replaceRecentBlockhash: true,
          commitment: "confirmed",
          accounts: { encoding: "base64", addresses: [source] },
        },
      ])
    )?.value;
  } catch (e) {
    return {
      status: "unavailable" as const,
      reason: e instanceof Error ? e.message : "Simulation unavailable.",
      at: deps.now(),
    };
  }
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
  return {
    status: "passed" as const,
    solChangeLamports:
      Number.isSafeInteger(pre) && Number.isSafeInteger(post)
        ? String(BigInt(post) - BigInt(pre))
        : null,
    feeLamports: known(v.fee) ? String(v.fee) : null,
    sourceAfter,
    ...(after === null ? { sourceClosed: true } : {}),
    unitsConsumed: Number.isSafeInteger(v.unitsConsumed)
      ? (v.unitsConsumed as number)
      : null,
    at,
  };
}

// The live comparison for any public address, without a wallet. The response carries the terms,
// the simulation and the market view, never the transaction itself.
export async function exitPreview(
  { wallet, source }: { wallet: string; source: string },
  deps: ExitDeps,
) {
  const q = await quoteExit({ wallet, source }, deps, false);
  if (q.transaction) {
    let tx: VersionedTransaction | null = null;
    try {
      tx = VersionedTransaction.deserialize(Buffer.from(q.transaction, "base64"));
    } catch {
      tx = null;
    }
    if (
      !tx ||
      tx.message.header.numRequiredSignatures !== 1 ||
      tx.message.staticAccountKeys[0]?.toBase58() !== wallet
    )
      throw Error(
        "The quoted sale is not paid and signed only by this wallet.",
      );
  }
  const [market, simulation] = await Promise.all([
    marketMark(deps, q.h, q.evidence.quote.outLamports),
    simulateSale(deps, source, q.transaction, q.unsignedReason),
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
  const receipt = new Transaction({
    feePayer: owner,
    blockhash: latest.blockhash,
    lastValidBlockHeight: latest.lastValidBlockHeight,
  });
  if (close) receipt.add(close);
  receipt.add(memo);
  return {
    base64: receipt
      .serialize({ requireAllSignatures: false, verifySignatures: false })
      .toString("base64"),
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
const RECEIPT_MEMO = /^last-bid:exit:(v1|v2):([a-f0-9]{64}):([1-9A-HJ-NP-Za-km-z]{64,88})(?::([1-9A-HJ-NP-Za-km-z]{32,44}))?$/;
const keyOf = (k: any) => (typeof k === "string" ? k : k?.pubkey);
function solChange(tx: any) {
  const before = tx.meta?.preBalances?.[0],
    after = tx.meta?.postBalances?.[0];
  if (!Number.isSafeInteger(before) || !Number.isSafeInteger(after))
    throw new ExitLookupError(
      "The transaction balances could not be read.",
      "invalid",
    );
  return {
    feeLamports: String(fee(tx.meta?.fee)),
    solChangeLamports: String(BigInt(after) - BigInt(before)),
    at: Number.isSafeInteger(tx.blockTime)
      ? new Date(tx.blockTime * 1000).toISOString()
      : null,
  };
}

// Reopen a finished exit from its closing receipt alone: read the memo, the close and the
// referenced swap at finalized commitment, and report what the holder's SOL balance did.
export async function exitRecord(signature: string, deps: ExitDeps) {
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
    return tx;
  };
  const close = await read(signature);
  const instructions: any[] = close.transaction?.message?.instructions ?? [];
  const memo = instructions.find(
    (i) => i?.programId === MEMO_PROGRAM && typeof i.parsed === "string",
  )?.parsed;
  const m = RECEIPT_MEMO.exec(memo ?? "");
  if (!m)
    throw new ExitLookupError(
      "This is not a Last Bid exit receipt. Paste the signature of the closing receipt, not the sale.",
      "other",
    );
  const [, version, evidenceHash, swapSignature, memoSource] = m;
  const closedBySwap = version === "v2";
  if ((closedBySwap && (!pubkey(memoSource) || instructions.length !== 1)) || (!closedBySwap && memoSource))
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
    evidenceHash,
    swap: s,
    close: c,
    netSolChangeLamports: String(
      BigInt(s.solChangeLamports) + BigInt(c.solChangeLamports),
    ),
  };
}
