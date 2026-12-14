import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import * as check from "../scripts/execution-check.ts";
import { SOL, TOKEN } from "../src/core.ts";

const wallet = "1".repeat(32);
const target = { wallet, mint: TOKEN, address: TOKEN, amount: "5", tokenProgram: TOKEN };

test("historical census exclusions match raw wallets and redacted UTF-8 SHA-256 prefixes", () => {
  const redacted = "h:8a83665f3798727f";
  assert.equal(check.censusWalletId(wallet), redacted);
  assert.equal(check.censusWalletId(redacted), redacted);
  assert.notEqual(check.censusWalletId(TOKEN), redacted);
  for (const invalid of ["h:8a83665f3798727", "h:8a83665f3798727g", "", null, 123])
    assert.throws(() => check.censusWalletId(invalid), /Invalid historical census wallet/);
});

const order = (extra: Record<string, unknown> = {}) => ({
  status: 200,
  payload: {
    inputMint: target.mint, outputMint: SOL, inAmount: "5", taker: wallet,
    router: "metis", outAmount: "10000", otherAmountThreshold: "9500", transaction: "AQ==",
    signatureFeeLamports: 5000, signatureFeePayer: wallet,
    prioritizationFeeLamports: 100, prioritizationFeePayer: TOKEN,
    rentFeeLamports: 0, rentFeePayer: null, ...extra,
  },
});
const simulation = {
  state: "passed", error: null, sourceState: "empty", sourceLamports: "2000000",
  holderBeforeLamports: "10000", holderAfterLamports: "15000",
  feeLamports: "5000", slot: 101, at: "2026-12-13T00:00:20Z",
} as const;
const burn = { ...simulation, sourceState: "closed", holderAfterLamports: "2005000" } as const;
const signers = { required: 1, payer: wallet, keys: [wallet], accounts: [wallet, target.address] };
const input = {
  target, eligibility: "eligible", match: "matched", gapMs: 60000,
  order: order(), simulation, burn, signers, depositLamports: "2000000", closeFeeLamports: "5000",
} as const;

test("the seven rules use distinct inputs and are scored against simulated cash changes", () => {
  const result = check.classifyExecution(input);
  assert.equal(result.kind, "empty");
  assert.deepEqual(result.charges, [
    { kind: "signature", lamports: "5000", payer: wallet },
    { kind: "priority", lamports: "100", payer: TOKEN },
    { kind: "rent", lamports: "0", payer: null },
  ]);
  assert.equal(result.netLamports, "5000");
  assert.equal(result.referenceMarginLamports, "5000");
  assert.equal(result.fullMarginLamports, "5000");
  assert.equal(result.minimumMarginLamports, "4500");
  assert.deepEqual(result.decisions, {
    gross5000: "sell", gross20000: "burn", gross25000: "burn", gross100000: "burn",
    feeSign: "sell", feeSignSimulation: "sell", full: "sell",
  });
  assert.equal(result.paired.gross20000, "missed_positive");
  const negative = check.classifyExecution({
    ...input, order: order({ outAmount: "4999", otherAmountThreshold: "4900" }),
    simulation: { ...simulation, holderAfterLamports: "9999" },
  });
  assert.equal(negative.referenceMarginLamports, "-1");
  assert.equal(negative.paired.feeSignSimulation, "avoided_negative");
  const tied = check.classifyExecution({
    ...input, order: order({ outAmount: "5000", otherAmountThreshold: "4900" }),
    simulation: { ...simulation, holderAfterLamports: "10000" },
  });
  assert.equal(tied.decisions.full, "tie");
  assert.equal(tied.paired.full, "tie");
  assert.equal(tied.decisions.gross5000, "sell", "the floor includes equality");
});

test("a real follow-up cost can reverse the fee sign, and simulated deltas can disagree with the quote", () => {
  const fullWins = check.classifyExecution({ ...input, closeFeeLamports: "11000" });
  assert.equal(fullWins.referenceMarginLamports, "-1000");
  assert.equal(fullWins.decisions.feeSignSimulation, "sell");
  assert.equal(fullWins.paired.feeSignSimulation, "negative_sale");
  assert.equal(fullWins.decisions.full, "burn");
  const quoteOverstates = check.classifyExecution({
    ...input, simulation: { ...simulation, holderAfterLamports: "9000" },
  });
  assert.equal(quoteOverstates.fullMarginLamports, "5000");
  assert.equal(quoteOverstates.referenceMarginLamports, "-1000");
  assert.equal(quoteOverstates.paired.full, "negative_sale");
  const differentStartingSol = check.classifyExecution({
    ...input, burn: { ...burn, holderBeforeLamports: "11000" },
  });
  assert.equal(differentStartingSol.referenceMarginLamports, null);
  assert.equal(differentStartingSol.decisions.full, "abstain");
  assert.equal(differentStartingSol.match, "changed");
});

test("missing costs or their payers never become zeros", () => {
  for (const extra of [
    { signatureFeePayer: null }, { rentFeeLamports: undefined }, { rentFeeLamports: -1 },
    { signatureFeePayer: "invalid" },
  ]) {
    const r = check.classifyExecution({ ...input, order: order(extra) });
    assert.equal(r.netLamports, null);
    assert.equal(r.decisions.feeSign, "abstain");
    assert.equal(r.paired.full, "abstention");
    assert.equal(r.decisions.gross5000, "sell");
    assert.equal(r.referenceMarginLamports, "5000");
  }
  const noClose = check.classifyExecution({ ...input, closeFeeLamports: null });
  assert.equal(noClose.decisions.feeSignSimulation, "sell");
  assert.equal(noClose.paired.full, "abstention_unpaired");
  const closed = check.classifyExecution({
    ...input, simulation: { ...simulation, sourceState: "closed", sourceLamports: null, holderAfterLamports: "2015000" },
  });
  assert.equal(closed.kind, "closed");
  assert.equal(closed.referenceMarginLamports, "10000");
  assert.equal(closed.decisions.full, "abstain");
});

test("unsupported, failed, changed, unreadable, missing order, and elapsed window stay distinct", () => {
  const changed = check.classifyExecution({ ...input, match: "changed" });
  assert.equal(changed.kind, "changed");
  assert.equal(changed.decisions.gross5000, "abstain");
  for (const [extra, expected] of [
    [{ eligibility: "unsupported" }, "unsupported"],
    [{ match: "unreadable" }, "unreadable"],
    [{ gapMs: 60001 }, "stale"],
    [{ order: { status: 500, payload: null } }, "missing_order"],
    [{ order: order({ transaction: null }) }, "missing_order"],
    [{ order: { status: 400, payload: { errorCode: "NO_ROUTES_FOUND" } } }, "no_route"],
    [{ order: order({ taker: TOKEN }) }, "mismatch"],
    [{ simulation: { ...simulation, state: "failed", error: { InstructionError: [3, { Custom: 6001 }] } } }, "failed"],
    [{ simulation: { ...simulation, sourceState: "unreadable" } }, "unreadable"],
    [{ simulation: undefined }, "unreadable"],
    [{ signers: { ...signers, required: 2 } }, "unsupported"],
  ] as const) {
    const r = check.classifyExecution({ ...input, ...extra });
    assert.equal(r.kind, expected);
    assert.equal(r.referenceMarginLamports, null);
    assert.equal(r.decisions.full, "abstain");
  }
  assert.equal(check.classifyExecution({ ...input, order: order({ transaction: null }) }).decisions.gross5000, "sell");
});

test("wallet, pooled and leave-largest-out summaries use the same paired denominator", () => {
  const a = "a".repeat(64), b = "b".repeat(64), c = "c".repeat(64);
  const fullWins = check.classifyExecution({ ...input, closeFeeLamports: "11000" });
  const blocked = check.classifyExecution({ ...input, eligibility: "unsupported" });
  const normal = check.classifyExecution(input);
  const out = check.summarizeExecution([
    { walletHash: a, result: fullWins }, { walletHash: a, result: normal },
    { walletHash: b, result: normal }, { walletHash: b, result: blocked },
  ], [a, b, c]);
  assert.equal(out.perWallet[b].eligible, 1);
  assert.equal(out.perWallet[c].sampled, 0);
  assert.equal(out.pooled.comparable, 3);
  assert.equal(out.pooled.pairs.feeSignSimulation.fullOnly, 1);
  assert.equal(out.pooled.pairs.feeSignSimulation.denominator, 3);
  assert.equal(out.pooled.rules.full.abstentions, 1);
  assert.equal(out.largestWallet, a);
  assert.equal(out.withoutLargest.comparable, 1);
  assert.equal(out.withoutLargest.pairs.feeSignSimulation.fullOnly, 0);
});

test("transaction signer extraction accepts legacy and v0 and rejects truncated headers", () => {
  const tx = (versioned: boolean, required: number) =>
    Buffer.concat([Buffer.from([required]), Buffer.alloc(64 * required), Buffer.from(versioned ? [0x80, required, 0, 0, 2] : [required, 0, 0, 2]), Buffer.alloc(32), Buffer.alloc(32, 7), Buffer.alloc(versioned ? 34 : 33)]).toString("base64");
  assert.deepEqual(check.txSigners(tx(true, 1))?.keys, [wallet]);
  assert.equal(check.txSigners(tx(false, 2))?.keys.length, 2);
  assert.equal(check.txSigners("AQ=="), null);
});

test("simulation parsing verifies the loaded source and separates a missing account field from closure", () => {
  const at = "2026-12-13T00:00:20Z";
  const packet = { ...signers, accounts: [wallet] };
  const end = { owner: TOKEN, lamports: 2000000, data: { parsed: { type: "account", info: {
    owner: wallet, mint: target.mint, isNative: false, state: "initialized", tokenAmount: { amount: "0" },
  } } } };
  const pre = { accountIndex: 1, mint: target.mint, owner: wallet, programId: TOKEN, uiTokenAmount: { amount: "5" } };
  const value = {
    err: null, preTokenBalances: [pre], preBalances: [10000, 2000000], postBalances: [15000, 0],
    accounts: [end], fee: 5000, loadedAddresses: { writable: [target.address], readonly: [] },
  };
  const simulate = (extra: Record<string, unknown> = {}) =>
    check.readSimulation({ context: { slot: 101 }, value: { ...value, ...extra } }, target, packet, at, "2000000");
  assert.equal(simulate().sourceState, "empty");
  assert.equal(simulate({ accounts: [null] }).sourceState, "closed");
  assert.equal(simulate({ accounts: null }).state, "unreadable");
  assert.equal(simulate({ preTokenBalances: [] }).state, "unreadable");
  assert.equal(simulate({ preTokenBalances: [{ ...pre, uiTokenAmount: { amount: "4" } }] }).state, "changed");
  assert.equal(simulate({ preBalances: [10000, 2000001] }).state, "changed");
  assert.equal(simulate({ err: "InsufficientFundsForFee", accounts: [null] }).state, "failed");
  assert.equal(simulate({ err: "InsufficientFundsForFee", accounts: [null] }).sourceState, "not_observed");
  assert.equal(simulate({ loadedAddresses: null }).state, "unsupported");
});

test("an existing destination is refused before observation and cannot be overwritten", async () => {
  const directory = await mkdtemp(join(tmpdir(), "last-bid-comparison-"));
  const path = join(directory, "fresh.json");
  try {
    await check.writeStudy(path, async () => ({ status: "fixture" }));
    let ran = false;
    await assert.rejects(check.writeStudy(path, async () => {
      ran = true;
      return { status: "other" };
    }), { code: "EEXIST" });
    assert.equal(ran, false);
    assert.deepEqual(JSON.parse(await readFile(path, "utf8")), { status: "fixture" });
  } finally {
    await rm(path, { force: true });
    await rmdir(directory);
  }
});
