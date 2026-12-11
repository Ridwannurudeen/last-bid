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
};
const fee = (x: unknown) =>
  Number.isSafeInteger(x) && (x as number) >= 0 ? BigInt(x as number) : 0n;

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
    (p?.signatureFeePayer !== undefined && p.signatureFeePayer !== wallet) ||
    typeof p?.transaction !== "string" ||
    !p.transaction ||
    !raw(p?.outAmount)
  )
    throw Error("The sale quote could not be verified for this exact balance.");
  const networkFeeLamports = String(
    fee(p.signatureFeeLamports) +
      fee(p.prioritizationFeeLamports) +
      fee(p.rentFeeLamports),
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
      networkFeeLamports,
      at: deps.now(),
    },
    accountDepositLamports: h.lamports,
    burnAlternative: { proceedsLamports: "0", saleRecord: false },
  };
  return {
    evidence,
    evidenceHash: hash(evidence),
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
