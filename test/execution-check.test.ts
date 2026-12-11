import assert from "node:assert/strict";
import { test } from "node:test";
import {
  classifyExecution,
  summarizeExecution,
  txSigners,
} from "../scripts/execution-check.ts";

const order = (extra: Record<string, unknown> = {}) => ({
  status: 200,
  payload: {
    inAmount: "5",
    outAmount: "40",
    transaction: "AQ==",
    signatureFeeLamports: 5000,
    prioritizationFeeLamports: 29,
    rentFeeLamports: 0,
    ...extra,
  },
});

test("a quote only counts as executable when the taker transaction simulates cleanly on the unchanged balance", () => {
  assert.equal(
    classifyExecution({
      balanceMatches: false,
      order: order(),
      simulationError: null,
    }).kind,
    "balance_changed",
  );
  assert.equal(
    classifyExecution({
      balanceMatches: true,
      order: { status: 200, payload: { errorCode: "NO_ROUTES_FOUND" } },
      simulationError: null,
    }).kind,
    "no_route_now",
  );
  assert.equal(
    classifyExecution({
      balanceMatches: true,
      order: { status: 400, payload: { error: "No routes found" } },
      simulationError: null,
    }).kind,
    "no_route_now",
  );
  assert.equal(
    classifyExecution({
      balanceMatches: true,
      order: { status: 500, payload: null },
      simulationError: null,
    }).kind,
    "unknown",
  );
  assert.equal(
    classifyExecution({
      balanceMatches: true,
      order: order({ transaction: null }),
      simulationError: null,
    }).kind,
    "unknown",
  );
  assert.equal(
    classifyExecution({
      balanceMatches: true,
      order: order(),
      simulationError: { InstructionError: [3, { Custom: 6001 }] },
    }).kind,
    "simulation_failed",
  );
  const ok = classifyExecution({
    balanceMatches: true,
    order: order(),
    simulationError: null,
  });
  assert.equal(
    classifyExecution({
      balanceMatches: true,
      order: order(),
      simulationError: "InsufficientFundsForFee",
    }).kind,
    "payer_unfunded",
  );
  assert.equal(ok.kind, "executes");
  assert.equal(ok.outLamports, "40");
  assert.equal(ok.netLamports, "-4989");
});

test("the summary keeps execution outcomes and net SOL separate from quotes", () => {
  const s = summarizeExecution([
    {
      classification: "sub_cent_route",
      result: { kind: "executes", outLamports: "3", netLamports: "-5026" },
    },
    { classification: "sub_cent_route", result: { kind: "simulation_failed" } },
    {
      classification: "sellable",
      result: {
        kind: "executes",
        outLamports: "9000000",
        netLamports: "8994971",
      },
    },
    { classification: "sellable", result: { kind: "balance_changed" } },
  ]);
  assert.deepEqual(s.sub_cent_route, {
    checked: 2,
    executes: 1,
    simulation_failed: 1,
    payer_unfunded: 0,
    needs_cosigner: 0,
    source_not_emptied: 0,
    no_route_now: 0,
    unknown: 0,
    balance_changed: 0,
    netNegative: 1,
  });
  assert.deepEqual(s.sellable, {
    checked: 2,
    executes: 1,
    simulation_failed: 0,
    payer_unfunded: 0,
    needs_cosigner: 0,
    source_not_emptied: 0,
    no_route_now: 0,
    unknown: 0,
    balance_changed: 1,
    netNegative: 0,
  });
});

test("only a transaction the holder alone can sign and that empties the account counts as executable", () => {
  const key = Buffer.alloc(32);
  const tx = (versioned: boolean, required: number) =>
    Buffer.concat([Buffer.from([required]), Buffer.alloc(64 * required), Buffer.from(versioned ? [0x80, required, 0, 1, 2] : [required, 0, 1, 2]), key, Buffer.alloc(32, 7)]).toString("base64");
  assert.deepEqual(txSigners(tx(true, 1)), { required: 1, payer: "1".repeat(32) });
  assert.deepEqual(txSigners(tx(false, 2)), { required: 2, payer: "1".repeat(32) });
  const ok = { balanceMatches: true, order: { status: 200, payload: { inAmount: "5", outAmount: "40", transaction: "AQ==", signatureFeeLamports: 5000 } }, simulationError: null };
  const solo = { required: 1, payerIsTaker: true };
  assert.equal(classifyExecution({ ...ok, signers: solo, sourceAfter: "0" }).kind, "executes");
  assert.equal(classifyExecution({ ...ok, signers: solo, sourceAfter: "closed" }).kind, "executes");
  assert.equal(classifyExecution({ ...ok, signers: { required: 2, payerIsTaker: true }, sourceAfter: "0" }).kind, "needs_cosigner");
  assert.equal(classifyExecution({ ...ok, signers: { required: 1, payerIsTaker: false }, sourceAfter: "0" }).kind, "needs_cosigner");
  assert.equal(classifyExecution({ ...ok, signers: solo, sourceAfter: "3" }).kind, "source_not_emptied");
  assert.equal(classifyExecution({ ...ok, signers: solo, sourceAfter: null }).kind, "source_not_emptied");
});
