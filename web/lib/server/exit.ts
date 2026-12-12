import {
  PublicKey,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { hash, pubkey, raw, SOL, TOKEN, TOKEN22 } from "../../../src/core.ts";

// Exit through the open market: the holder sells the full balance on Jupiter, then closes the
// emptied account with a memo that anchors the evidence hash on chain. The server never signs.
export const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const ROUTE_CODES = ["NO_ROUTES_FOUND", "COULD_NOT_FIND_ANY_ROUTE"];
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
    "/api/v3/simple/price?ids=solana&vs_currencies=usd";
  const source = pro ? "coingecko" : "geckoterminal";
  const [token, sol] = await Promise.allSettled([
    deadline(deps.fetchJson(url, headers)),
    deadline(deps.fetchJson(priceUrl, headers)),
  ]);
  const at = deps.now();
  const a =
    token.status === "fulfilled" && token.value.status === 200
      ? token.value.payload?.data?.attributes
      : null;
  if (!a || typeof a !== "object")
    return {
      available: false,
      source,
      url,
      reason:
        token.status === "rejected" && token.reason instanceof Error
          ? token.reason.message
          : "No token data was returned for this mint.",
      at,
    };
  const price = decimal(a.price_usd);
  const solUsd =
    sol.status === "fulfilled" && sol.value.status === 200
      ? decimal(sol.value.payload?.solana?.usd)
      : null;
  return {
    available: true,
    source,
    url,
    priceUrl,
    name: text(a.name),
    symbol: text(a.symbol),
    priceUsd: text(a.price_usd),
    reserveUsd: text(a.total_reserve_in_usd),
    volume24hUsd: text(a.volume_usd?.h24),
    markMicros:
      price === null || h.decimals === null
        ? null
        : String(
            (price.c * BigInt(h.amount) * 1000000n) /
              10n ** (price.s + BigInt(h.decimals)),
          ),
    solUsdMicros:
      solUsd === null ? null : String((solUsd.c * 1000000n) / 10n ** solUsd.s),
    bidMicros:
      solUsd === null
        ? null
        : String(
            (BigInt(outLamports) * solUsd.c * 1000000n) /
              (1000000000n * 10n ** solUsd.s),
          ),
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
    throw Error("This token account is not held by the connected wallet.");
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

export async function exitOrder(
  { wallet, source }: { wallet: string; source: string },
  deps: ExitDeps,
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
    throw Error("No sale route was returned for this full balance.");
  if (
    status !== 200 ||
    p?.inputMint !== h.mint ||
    p?.outputMint !== SOL ||
    p?.inAmount !== h.amount ||
    p?.taker !== wallet ||
    (typeof p?.signatureFeePayer === "string" &&
      p.signatureFeePayer !== wallet) ||
    typeof p?.transaction !== "string" ||
    !p.transaction ||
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
  const market = await marketMark(deps, h, p.outAmount as string);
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
    evidence,
    evidenceHash: hash(evidence),
    market,
    transaction: p.transaction as string,
    outLamports: p.outAmount as string,
    networkFeeLamports,
    accountDepositLamports: h.lamports,
  };
}

function soldExactBalance(
  tx: any,
  source: string,
  mint: string,
  amount: string,
) {
  const keys = [
    ...(tx.transaction?.message?.accountKeys ?? []),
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
      encoding: "json",
    },
  ]);
  if (!tx)
    throw Error(
      "The sale transaction was not found at confirmed commitment yet.",
    );
  if (tx.meta?.err !== null)
    throw Error("The sale transaction failed on chain.");
  if (tx.transaction?.message?.accountKeys?.[0] !== wallet)
    throw Error("The sale transaction was not signed by this wallet.");
  if (!soldExactBalance(tx, source, evidence.mint, evidence.amount))
    throw Error(
      "The sale transaction did not sell the exact balance in the evidence.",
    );
  const h = await holding(deps, wallet, source);
  if (h.amount !== "0")
    throw Error(
      "The token account still holds a balance. Close it only after the full sale lands.",
    );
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
  const close = new TransactionInstruction({
    programId: new PublicKey(h.tokenProgram),
    data: Buffer.from([9]),
    keys: [
      { pubkey: account, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
    ],
  });
  const memo = new TransactionInstruction({
    programId: new PublicKey(MEMO_PROGRAM),
    data: Buffer.from(
      "last-bid:exit:v1:" + evidenceHash + ":" + swapSignature,
      "utf8",
    ),
    keys: [{ pubkey: owner, isSigner: true, isWritable: false }],
  });
  const receipt = new Transaction({
    feePayer: owner,
    blockhash: latest.blockhash,
    lastValidBlockHeight: latest.lastValidBlockHeight,
  }).add(close, memo);
  return {
    base64: receipt
      .serialize({ requireAllSignatures: false, verifySignatures: false })
      .toString("base64"),
    evidenceHash,
    blockhash: latest.blockhash as string,
    lastValidBlockHeight: latest.lastValidBlockHeight as number,
    tokenProgram: h.tokenProgram,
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
const RECEIPT_MEMO = /^last-bid:exit:v1:([a-f0-9]{64}):([1-9A-HJ-NP-Za-km-z]{64,88})$/;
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
  const [, evidenceHash, swapSignature] = m;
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
    !shut ||
    !pubkey(shut.account) ||
    shut.owner !== wallet ||
    shut.destination !== wallet
  )
    throw new ExitLookupError("The receipt does not close the holder's own token account.", "invalid");
  const swap = await read(swapSignature);
  const keys: unknown[] = (swap.transaction?.message?.accountKeys ?? []).map(
    keyOf,
  );
  if (keys[0] !== wallet)
    throw new ExitLookupError("The sale was not signed by the receipt wallet.", "invalid");
  const index = keys.indexOf(shut.account);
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
    source: shut.account as string,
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
