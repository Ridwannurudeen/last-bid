import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { open, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { hash, pubkey, raw, SOL, TOKEN, TOKEN22 } from "../src/core.ts";

const SCHEMA = "last-bid-comparison/2";
const GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const MAX_GAP = 60000;
const ENROLLMENT_END = Date.parse("2026-12-14T20:00:00Z");
const OBSERVATION_END = Date.parse("2026-12-14T23:00:00Z");
const FLOOR = { gross5000: 5000n, gross20000: 20000n, gross25000: 25000n, gross100000: 100000n };
const RULES = ["gross5000", "gross20000", "gross25000", "gross100000", "feeSign", "feeSignSimulation", "full"] as const;
const BASELINES = RULES.slice(0, -1);
const KINDS = ["unsupported", "failed", "changed", "unreadable", "missing_order", "empty", "closed", "stale", "no_route", "mismatch", "not_emptied"] as const;
const ROUTE_ERRORS = ["NO_ROUTES_FOUND", "COULD_NOT_FIND_ANY_ROUTE", "No routes found", "Could not find any route"];
type Kind = typeof KINDS[number];
type Rule = typeof RULES[number];
type Decision = "sell" | "burn" | "tie" | "abstain";
type Paired = "missed_positive" | "avoided_negative" | "positive_sale" | "negative_sale" | "tie" | "wrong_tie" | "wrong_choice" | "abstention" | "abstention_unpaired" | "unpaired";
type Target = { wallet: string; address: string; mint: string; amount: string; tokenProgram: string };
type Order = { status: number; payload: Record<string, unknown> | null };
type Match = "matched" | "changed" | "unreadable" | "stale";
type SourceState = "empty" | "closed" | "nonempty" | "unreadable" | "not_observed";
type Simulation = {
  state: "passed" | "failed" | "unreadable" | "changed" | "unsupported";
  error: unknown;
  sourceState: SourceState;
  sourceLamports: string | null;
  holderBeforeLamports: string | null;
  holderAfterLamports: string | null;
  feeLamports: string | null;
  slot: number | null;
  at: string;
};
type Signers = { required: number; payer: string; keys: string[]; accounts: string[] };
type ExecutionInput = {
  target: Target;
  eligibility: "eligible" | "unsupported";
  match: Match;
  gapMs: number;
  order?: Order;
  simulation?: Simulation;
  burn?: Simulation;
  signers?: Signers | null;
  depositLamports: string;
  closeFeeLamports?: string | null;
};

const record = (x: unknown): Record<string, unknown> =>
  x && typeof x === "object" && !Array.isArray(x) ? x as Record<string, unknown> : {};
const integer = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const lamports = (x: unknown) => integer(x) ? String(x) : null;
const slotOf = (x: unknown) => {
  const slot = record(record(x).context).slot;
  return integer(slot) ? slot : null;
};
const timestamp = () => new Date().toISOString();
const ascii = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const digest = (x: unknown): x is string => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
const utc = (x: unknown): x is string =>
  typeof x === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(x) && Number.isFinite(Date.parse(x));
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
  let value = 0;
  for (let i = 0; i < 3 && at + i < b.length; i++) {
    const byte = b[at + i];
    if ((i === 2 && byte > 3) || (i > 0 && byte === 0)) return null;
    value |= (byte & 0x7f) << (7 * i);
    if (!(byte & 0x80)) return { value, size: i + 1 };
  }
  return null;
}

export function txSigners(base64: string): Signers | null {
  const b = Buffer.from(base64, "base64");
  if (b.toString("base64") !== base64) return null;
  const sigs = compactU16(b, 0);
  if (!sigs) return null;
  let at = sigs.size + 64 * sigs.value;
  if (at + 3 >= b.length) return null;
  if (b[at] & 0x80) {
    if (b[at] !== 0x80) return null;
    at++;
  }
  const required = b[at], keys = compactU16(b, at + 3);
  if (!keys || !required || required !== sigs.value || required > keys.value) return null;
  const start = at + 3 + keys.size;
  if (start + 32 * keys.value + 33 > b.length) return null;
  const accounts = Array.from({ length: keys.value }, (_, i) =>
    base58(b.subarray(start + 32 * i, start + 32 * (i + 1))),
  );
  return { required, payer: accounts[0], keys: accounts.slice(0, required), accounts };
}

function sign(n: bigint | null): Decision {
  return n === null ? "abstain" : n > 0n ? "sell" : n < 0n ? "burn" : "tie";
}

function paired(decision: Decision, reference: Decision): Paired {
  if (decision === "abstain") return reference === "abstain" ? "abstention_unpaired" : "abstention";
  if (reference === "abstain") return "unpaired";
  if (reference === "tie") return decision === "tie" ? "tie" : "wrong_tie";
  if (decision === "tie") return "wrong_choice";
  if (reference === "sell") return decision === "sell" ? "positive_sale" : "missed_positive";
  return decision === "sell" ? "negative_sale" : "avoided_negative";
}

function quoteMatches(p: Record<string, unknown>, target: Target) {
  return p.inputMint === target.mint && p.outputMint === SOL && p.inAmount === target.amount &&
    p.taker === target.wallet && ["metis", "dflow", "okx"].some(router => p.router === router) &&
    (p.swapMode === undefined || p.swapMode === "ExactIn");
}

export function classifyExecution({ target, eligibility, match, gapMs, order, simulation, burn, signers, depositLamports, closeFeeLamports }: ExecutionInput) {
  const p = order?.payload ?? {};
  const charges = [
    ["signature", p.signatureFeeLamports, p.signatureFeePayer],
    ["priority", p.prioritizationFeeLamports, p.prioritizationFeePayer],
    ["rent", p.rentFeeLamports, p.rentFeePayer],
  ].map(([kind, amount, payer]) => ({ kind, lamports: lamports(amount), payer: pubkey(payer) ? payer : null }));
  const fees = charges.every(c => c.lamports === "0" || (c.lamports !== null && c.payer !== null))
    ? charges.reduce((sum, c) => sum + (c.payer === target.wallet ? BigInt(c.lamports!) : 0n), 0n)
    : null;
  const exact = quoteMatches(p, target);
  const out = order?.status === 200 && exact && raw(p.outAmount) && p.outAmount !== "0" ? p.outAmount : null;
  const minimum = out !== null && raw(p.otherAmountThreshold) && BigInt(p.otherAmountThreshold) <= BigInt(out)
    ? p.otherAmountThreshold : null;
  const net = fees !== null && out !== null ? BigInt(out) - fees : null;
  if (match === "matched" && (burn?.state === "changed" ||
    (raw(simulation?.holderBeforeLamports) && raw(burn?.holderBeforeLamports) &&
      simulation.holderBeforeLamports !== burn.holderBeforeLamports))) match = "changed";
  const base: Kind | null = eligibility === "unsupported" ? "unsupported"
    : match !== "matched" ? match : !Number.isFinite(gapMs) || gapMs < 0 || gapMs > MAX_GAP ? "stale" : null;
  let kind: Kind;
  if (base) kind = base;
  else if (order && [200, 400].includes(order.status) && ROUTE_ERRORS.some(e => [p.errorCode, p.error, p.errorMessage].includes(e))) kind = "no_route";
  else if (order?.status === 200 && raw(p.outAmount) && p.outAmount !== "0" && !exact) kind = "mismatch";
  else if (out === null || typeof p.transaction !== "string" || p.transaction.length === 0) kind = "missing_order";
  else if (!signers || signers.required !== 1 || signers.payer !== target.wallet) kind = "unsupported";
  else if (charges[0].payer !== null && charges[0].payer !== signers.payer) kind = "mismatch";
  else if (!simulation) kind = "unreadable";
  else if (simulation.state !== "passed") kind = simulation.state;
  else if (simulation.sourceState === "empty" || simulation.sourceState === "closed") kind = simulation.sourceState;
  else kind = simulation.sourceState === "nonempty" ? "not_emptied" : "unreadable";
  const executed = kind === "empty" || kind === "closed";
  const saleClose = kind === "closed" ? 0n :
    kind === "empty" && raw(simulation?.sourceLamports) && raw(closeFeeLamports) &&
    raw(simulation?.holderAfterLamports) && BigInt(simulation.holderAfterLamports) >= BigInt(closeFeeLamports)
      ? BigInt(simulation.sourceLamports) - BigInt(closeFeeLamports) : null;
  const saleDelta = saleClose !== null && raw(simulation?.holderBeforeLamports) && raw(simulation?.holderAfterLamports)
    ? BigInt(simulation.holderAfterLamports) - BigInt(simulation.holderBeforeLamports) + saleClose : null;
  const burnDelta = burn?.state === "passed" && burn.sourceState === "closed" &&
    raw(burn.holderBeforeLamports) && raw(burn.holderAfterLamports)
    ? BigInt(burn.holderAfterLamports) - BigInt(burn.holderBeforeLamports) : null;
  const reference = saleDelta !== null && burnDelta !== null ? saleDelta - burnDelta : null;
  const burnEstimate = burn?.state === "passed" && burn.sourceState === "closed" &&
    raw(depositLamports) && raw(burn.feeLamports)
    ? BigInt(depositLamports) - BigInt(burn.feeLamports) : null;
  const adjustment = kind === "empty" && saleClose !== null && burnEstimate !== null ? saleClose - burnEstimate : null;
  const full = adjustment !== null && net !== null ? net + adjustment : null;
  const gross = !base && !["mismatch", "no_route", "changed", "stale"].includes(kind) && out !== null ? BigInt(out) : null;
  const decisions = Object.fromEntries(RULES.map(rule => {
    if (rule === "full") return [rule, sign(full)];
    if (rule === "feeSignSimulation") return [rule, sign(executed ? net : null)];
    if (rule === "feeSign") return [rule, sign(gross !== null ? net : null)];
    return [rule, gross === null ? "abstain" : gross >= FLOOR[rule] ? "sell" : "burn"];
  })) as Record<Rule, Decision>;
  const referenceDecision = sign(reference);
  return {
    kind, eligible: eligibility === "eligible", match, charges, outLamports: out, minimumOutLamports: minimum,
    holderFeesLamports: fees?.toString() ?? null, netLamports: net?.toString() ?? null,
    saleCashChangeLamports: saleDelta?.toString() ?? null, burnCashChangeLamports: burnDelta?.toString() ?? null,
    referenceMarginLamports: reference?.toString() ?? null, referenceDecision,
    fullMarginLamports: full?.toString() ?? null,
    minimumMarginLamports: adjustment !== null && minimum !== null && fees !== null ? String(BigInt(minimum) - fees + adjustment) : null,
    fullAbstention: full !== null ? null : !executed ? kind : net === null ? "swap_fees_incomplete"
      : kind === "closed" ? "expected_refund_unverified" : saleClose === null ? "close_terms_incomplete"
      : "burn_terms_incomplete",
    decisions,
    paired: Object.fromEntries(RULES.map(rule => [rule, paired(decisions[rule], referenceDecision)])) as Record<Rule, Paired>,
  };
}

type SummaryRow = { walletHash: string; result: ReturnType<typeof classifyExecution>; burnSimulation?: Simulation | null };
function summarize(rows: SummaryRow[]) {
  const kinds = Object.fromEntries(KINDS.map(k => [k, 0])) as Record<Kind, number>;
  const rules = Object.fromEntries(RULES.map(rule => [rule, {
    correct: 0, missedPositive: 0, avoidedNegative: 0, negativeSales: 0, ties: 0,
    correctTies: 0, abstentions: 0, pairedAbstentions: 0, unpairedAbstentions: 0,
  }]));
  const pairs = Object.fromEntries(BASELINES.map(rule => [rule, {
    denominator: 0, fullOnly: 0, baselineOnly: 0, bothCorrect: 0, neitherCorrect: 0,
    bothWrong: 0, anyAbstention: 0, unavailable: 0, additionalCorrect: 0,
  }]));
  let eligible = 0, comparable = 0, burnFailures = 0;
  for (const { result: r, burnSimulation } of rows) {
    kinds[r.kind]++;
    if (r.eligible) eligible++;
    if (burnSimulation?.state === "failed") burnFailures++;
    const observed = r.referenceDecision !== "abstain";
    if (observed) comparable++;
    for (const rule of RULES) {
      const s = rules[rule], outcome = r.paired[rule];
      if (observed && r.decisions[rule] === r.referenceDecision) s.correct++;
      if (outcome === "missed_positive") s.missedPositive++;
      if (outcome === "avoided_negative") s.avoidedNegative++;
      if (outcome === "negative_sale") s.negativeSales++;
      if (r.referenceDecision === "tie") s.ties++;
      if (outcome === "tie") s.correctTies++;
      if (r.decisions[rule] === "abstain") {
        s.abstentions++;
        if (observed) s.pairedAbstentions++;
        else s.unpairedAbstentions++;
      }
    }
    for (const rule of BASELINES) {
      const s = pairs[rule];
      if (!observed) {
        s.unavailable++;
        continue;
      }
      s.denominator++;
      const full = r.decisions.full === r.referenceDecision, baseline = r.decisions[rule] === r.referenceDecision;
      if (r.decisions.full === "abstain" || r.decisions[rule] === "abstain") s.anyAbstention++;
      else if (!full && !baseline) s.bothWrong++;
      s[full ? baseline ? "bothCorrect" : "fullOnly" : baseline ? "baselineOnly" : "neitherCorrect"]++;
      s.additionalCorrect += Number(full) - Number(baseline);
    }
  }
  return { sampled: rows.length, eligible, comparable, burnFailures, kinds, rules, pairs };
}

export function summarizeExecution(rows: SummaryRow[], walletHashes = [...new Set(rows.map(r => r.walletHash))]) {
  const perWallet = Object.fromEntries(walletHashes.map(w => [w, summarize(rows.filter(r => r.walletHash === w))]));
  const largestWallet = [...walletHashes].sort((a, b) => perWallet[b].eligible - perWallet[a].eligible || ascii(a, b))[0] ?? null;
  return { perWallet, pooled: summarize(rows), largestWallet, withoutLargest: summarize(rows.filter(r => r.walletHash !== largestWallet)) };
}

export async function writeStudy<T extends object>(out: string, observe: () => Promise<T>) {
  const file = await open(out, "wx", 0o600);
  try {
    const report = await observe();
    await file.writeFile(JSON.stringify(report, null, 2) + "\n");
    return report;
  } finally {
    await file.close();
  }
}

// Public census rows use a raw UTF-8 digest prefix. Existing protocol commitments
// use the full canonical-JSON hash and must still be checked independently.
export function censusWalletId(value: unknown): string {
  if (typeof value === "string" && /^h:[0-9a-f]{16}$/.test(value)) return value;
  if (!pubkey(value)) throw Error("Invalid historical census wallet.");
  return "h:" + createHash("sha256").update(value).digest("hex").slice(0, 16);
}

const root = new URL("../", import.meta.url);
async function enrollment(source: string) {
  const bytes = await readFile(source);
  const m = record(JSON.parse(bytes.toString("utf8")));
  if (m.schema !== "last-bid-comparison-enrollment/1" || typeof m.protocolCommit !== "string" ||
    !/^[a-f0-9]{40}$/.test(m.protocolCommit) || !utc(m.frozenAt) || !Array.isArray(m.wallets) ||
    m.wallets.length < 1 || m.wallets.length > 5 || !Array.isArray(m.priorProbeWalletHashes) ||
    m.priorProbeWalletHashes.length < 5 || !m.priorProbeWalletHashes.every(digest) ||
    new Set(m.priorProbeWalletHashes).size !== m.priorProbeWalletHashes.length)
    throw Error("Expected a frozen comparison enrollment with a protocol commit and prior probe exclusions.");
  const frozen = Date.parse(m.frozenAt);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  const protocol = git("show", m.protocolCommit + ":docs/proof/comparison.md").replace(/\r\n/g, "\n");
  if (protocol !== (await readFile(new URL("docs/proof/comparison.md", root), "utf8")).replace(/\r\n/g, "\n"))
    throw Error("The working protocol differs from the pre-registration commit.");
  const protocolAt = Number(git("show", "-s", "--format=%ct", m.protocolCommit).trim()) * 1000;
  if (!Number.isSafeInteger(protocolAt) || protocolAt <= 0 || frozen > Date.now() ||
    frozen >= OBSERVATION_END || (m.wallets.length < 5 && frozen < ENROLLMENT_END))
    throw Error("Enrollment freeze does not match the pre-registered schedule.");

  const prior = new Set(m.priorProbeWalletHashes as string[]);
  const local = async (path: string) => record(JSON.parse(await readFile(new URL(path, root), "utf8")));
  const historical = await local("census/historical-gate-2026-12-10.json");
  const census = await local("census/cohort-2026-12-11.json");
  const selection = await local("census/selection-attempt-2026-12-11.json");
  if (!Array.isArray(historical.wallets) || historical.wallets.length !== 5 ||
    !Array.isArray(census.publicWallets) || census.publicWallets.length < 30 ||
    !Array.isArray(selection.publicWallets) || selection.publicWallets.length !== 30 ||
    !digest(census.ownerWalletHash) || !Array.isArray(census.formalWalletHashes) ||
    census.formalWalletHashes.length !== 5 || !census.formalWalletHashes.every(digest))
    throw Error("Historical cohort commitments are incomplete.");
  for (const w of historical.wallets) {
    const h = record(w).walletHash;
    if (!digest(h)) throw Error("Invalid historical wallet commitment.");
    prior.add(h);
  }
  for (const w of [...census.publicWallets, ...selection.publicWallets]) {
    prior.add(censusWalletId(record(w).wallet));
  }
  for (const h of [census.ownerWalletHash, ...census.formalWalletHashes as string[]]) prior.add(h);
  const wallets = m.wallets.map((w: unknown) => {
    const { wallet, consentedAt } = record(w);
    if (!pubkey(wallet) || !utc(consentedAt) || Date.parse(consentedAt) <= protocolAt ||
      Date.parse(consentedAt) > Math.min(frozen, ENROLLMENT_END))
      throw Error("A holder's enrollment does not match the pre-registered schedule.");
    const walletHash = hash(wallet);
    if (prior.has(walletHash) || prior.has(censusWalletId(wallet))) throw Error("Enrollment contains a prior-cohort wallet.");
    prior.add(walletHash);
    return { wallet, walletHash, consentedAt };
  }).sort((a, b) => Date.parse(a.consentedAt) - Date.parse(b.consentedAt) || ascii(a.walletHash, b.walletHash));
  return { protocolCommit: m.protocolCommit, frozenAt: m.frozenAt, wallets, sha256: createHash("sha256").update(bytes).digest("hex") };
}

function holding(account: unknown) {
  const a = record(account), i = record(record(record(a.data).parsed).info);
  const { owner, mint, state, isNative, delegate, closeAuthority } = i;
  const amount = record(i.tokenAmount).amount, deposit = lamports(a.lamports);
  if ((a.owner !== TOKEN && a.owner !== TOKEN22) || !pubkey(owner) || !pubkey(mint) || !raw(amount) ||
    typeof state !== "string" || typeof isNative !== "boolean" || deposit === null ||
    (delegate != null && !pubkey(delegate)) || (closeAuthority != null && !pubkey(closeAuthority))) return null;
  return { tokenProgram: a.owner, owner, mint, amount, deposit, state, isNative,
    delegate: delegate ?? null, closeAuthority: closeAuthority ?? null };
}
type Holding = NonNullable<ReturnType<typeof holding>>;

export function readSimulation(reply: unknown, target: Target, signers: Signers, at: string, deposit: string): Simulation {
  const v = record(record(reply).value), slot = slotOf(reply);
  const loaded = record(v.loadedAddresses);
  const keys = [...signers.accounts, ...(Array.isArray(loaded.writable) ? loaded.writable : []),
    ...(Array.isArray(loaded.readonly) ? loaded.readonly : [])];
  const index = keys.indexOf(target.address), holderIndex = keys.indexOf(target.wallet);
  const before = Array.isArray(v.preTokenBalances)
    ? v.preTokenBalances.map(record).find(b => b.accountIndex === index) : undefined;
  const after = Array.isArray(v.accounts) ? v.accounts[0] : undefined;
  const end = holding(after);
  const holderBefore = Array.isArray(v.preBalances) ? lamports(v.preBalances[holderIndex]) : null;
  const holderAfter = Array.isArray(v.postBalances) ? lamports(v.postBalances[holderIndex]) : null;
  const sourceBefore = Array.isArray(v.preBalances) ? lamports(v.preBalances[index]) : null;
  const observation = {
    slot, at, feeLamports: lamports(v.fee), error: v.err ?? null,
    holderBeforeLamports: holderBefore, holderAfterLamports: holderAfter,
  };
  if (slot === null || !Object.hasOwn(v, "err"))
    return { ...observation, state: "unreadable", sourceState: "not_observed", sourceLamports: null };
  if (v.err !== null)
    return { ...observation, state: "failed", sourceState: "not_observed", sourceLamports: null };
  if (index < 0)
    return { ...observation, state: "unsupported", sourceState: "not_observed", sourceLamports: null };
  if (!before || !raw(record(before.uiTokenAmount).amount))
    return { ...observation, state: "unreadable", sourceState: "not_observed", sourceLamports: null };
  if (before.mint !== target.mint || record(before.uiTokenAmount).amount !== target.amount ||
    (sourceBefore !== null && sourceBefore !== deposit) ||
    (before.owner !== undefined && before.owner !== target.wallet) ||
    (before.programId !== undefined && before.programId !== target.tokenProgram))
    return { ...observation, state: "changed", sourceState: "not_observed", sourceLamports: null };
  if (after === null) return { ...observation, state: "passed", sourceState: "closed", sourceLamports: null };
  if (!end)
    return { ...observation, state: "unreadable", sourceState: "unreadable", sourceLamports: null };
  if (end.mint !== target.mint || end.owner !== target.wallet || end.tokenProgram !== target.tokenProgram ||
    end.state !== "initialized" || end.isNative || end.delegate || (end.closeAuthority && end.closeAuthority !== target.wallet))
    return { ...observation, state: "unsupported", sourceState: "unreadable", sourceLamports: null };
  return { ...observation, state: "passed", sourceState: end.amount === "0" ? "empty" : "nonempty", sourceLamports: end.deposit };
}

async function json(url: string, init: RequestInit, timeout: number) {
  try {
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) });
    return { status: r.status, payload: record(await r.json().catch(() => null)) };
  } catch {
    return { status: 0, payload: {} };
  }
}

export async function collectStudy(registration: Awaited<ReturnType<typeof enrollment>>, rpcUrl: string, key: string) {
  const rpcOrigin = new URL(rpcUrl).origin;
  // Use the web app's installed transaction compiler. These messages are never signed or sent.
  const require = createRequire(new URL("web/package.json", root));
  const { PublicKey, Transaction, TransactionInstruction } = require("@solana/web3.js") as typeof import("../web/node_modules/@solana/web3.js/lib/index.d.ts");
  const rpc = async (method: string, params: unknown[], timeout = 15000) => {
    const r = await json(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }, timeout);
    return r.status === 200 ? r.payload.result : undefined;
  };
  if (await rpc("getGenesisHash", []) !== GENESIS) throw Error("Study requires a verified Solana mainnet RPC.");
  const commitment = "confirmed";
  const accountConfig = { encoding: "jsonParsed", commitment };
  const inventories = [];
  for (const entry of registration.wallets) {
    const accounts = new Map<string, Holding>();
    const reads = [];
    for (const programId of [TOKEN, TOKEN22]) {
      const requestedAt = timestamp();
      const reply = await rpc("getTokenAccountsByOwner", [entry.wallet, { programId }, accountConfig]);
      const at = timestamp(), slot = slotOf(reply), value = record(reply).value;
      let complete = slot !== null && Array.isArray(value);
      if (Array.isArray(value)) {
        for (const item of value) {
          const { pubkey: address, account } = record(item);
          const h = holding(account);
          if (!pubkey(address) || !h || h.owner !== entry.wallet || h.tokenProgram !== programId || accounts.has(address)) {
            complete = false;
            continue;
          }
          accounts.set(address, h);
        }
      }
      reads.push({ programId, slot, requestedAt, at, complete });
    }
    const complete = reads.every(r => r.complete);
    const positive = [...accounts].filter(([, h]) => h.amount !== "0");
    const sample = complete ? positive.map(([address, h]) => ({
      address, h, rank: createHash("sha256").update(SCHEMA + ":" + address).digest("hex"),
    })).sort((a, b) => ascii(a.rank, b.rank) || ascii(a.address, b.address)).slice(0, 40) : [];
    const mintCounts = new Map<string, number>();
    for (const [, h] of positive) mintCounts.set(h.mint, (mintCounts.get(h.mint) ?? 0) + 1);
    const inventory = { walletHash: entry.walletHash, complete, reads, positiveAccounts: complete ? positive.length : null,
      sampled: sample.length, outsideCap: complete ? positive.length - sample.length : null };
    inventories.push({ entry, inventory, sample, mintCounts });
  }

  const rows = [];
  for (const { entry, inventory, sample, mintCounts } of inventories) {
    const wallet = entry.wallet;
    for (const { address, h } of sample) {
      const target = { wallet, address, mint: h.mint, amount: h.amount, tokenProgram: h.tokenProgram };
      const unsupported = h.tokenProgram !== TOKEN ? "token_program" : h.isNative || h.mint === SOL ? "wrapped_sol"
        : h.state !== "initialized" ? "account_state" : h.delegate || (h.closeAuthority && h.closeAuthority !== wallet) ? "account_authority"
        : mintCounts.get(h.mint)! > 1 ? "multiple_positive_accounts" : null;
      const startedAt = timestamp(), start = performance.now();
      const observations: { step: string; requestedAt: string; at: string; slot: number | null }[] = [];
      let minSlot = Math.max(...inventory.reads.map(r => r.slot ?? 0)), staleSlot = false;
      const remaining = () => Math.min(15000, Math.floor(MAX_GAP - (performance.now() - start)), OBSERVATION_END - Date.now());
      const request = async (step: string, method: string, params: unknown[]) => {
        const requestedAt = timestamp(), timeout = remaining();
        if (timeout <= 0) return undefined;
        const reply = await rpc(method, params, timeout);
        const at = timestamp(), slot = slotOf(reply);
        observations.push({ step, requestedAt, at, slot });
        if (slot !== null && slot < minSlot) staleSlot = true;
        if (slot !== null) minSlot = Math.max(minSlot, slot);
        return reply;
      };
      const sourceRead = () => request("source", "getAccountInfo", [address, { ...accountConfig, minContextSlot: minSlot }]);
      const matchSource = (reply: unknown): Match => {
        if (slotOf(reply) === null) return "unreadable";
        const a = record(reply).value, current = holding(a);
        if (!current) return a === null ? "changed" : "unreadable";
        return hash(h) === hash(current) ? "matched" : "changed";
      };
      const simulate = async (step: string, packet: string, signers: Signers) => {
        const reply = await request(step, "simulateTransaction", [packet, {
          encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment,
          minContextSlot: minSlot, accounts: { encoding: "jsonParsed", addresses: [address] },
        }]);
        return readSimulation(reply, target, signers, timestamp(), h.deposit);
      };
      let match: Match = "matched", order: Order | undefined, signers: Signers | null = null;
      let simulation: Simulation | undefined, burn: Simulation | undefined, closeFeeLamports: string | null = null;
      if (!unsupported && Date.now() < OBSERVATION_END) {
        match = matchSource(await sourceRead());
        if (match === "matched" && !staleSlot && remaining() > 0) {
          const url = "https://api.jup.ag/swap/v2/order?" + new URLSearchParams({
            inputMint: h.mint, outputMint: SOL, amount: h.amount, taker: wallet, excludeRouters: "jupiterz",
          });
          const requestedAt = timestamp();
          order = await json(url, { headers: { "x-api-key": key } }, remaining());
          observations.push({ step: "order", requestedAt, at: timestamp(), slot: null });
          const p = order.payload ?? {};
          if (order.status === 200 && quoteMatches(p, target) && raw(p.outAmount) && p.outAmount !== "0" &&
            typeof p.transaction === "string" && p.transaction) {
            signers = txSigners(p.transaction);
            if (signers && signers.required === 1 && signers.payer === wallet)
              simulation = await simulate("swap", p.transaction, signers);
          }
          if (simulation?.state === "passed" && ["empty", "closed"].includes(simulation.sourceState)) {
            const latest = await request("blockhash", "getLatestBlockhash", [{ commitment, minContextSlot: minSlot }]);
            const blockhash = record(record(latest).value).blockhash;
            if (pubkey(blockhash) && !staleSlot) {
              const owner = new PublicKey(wallet), account = new PublicKey(address), mint = new PublicKey(h.mint);
              const programId = new PublicKey(TOKEN);
              const close = new TransactionInstruction({ programId, data: Buffer.from([9]), keys: [
                { pubkey: account, isSigner: false, isWritable: true },
                { pubkey: owner, isSigner: false, isWritable: true },
                { pubkey: owner, isSigner: true, isWritable: false },
              ] });
              const data = Buffer.alloc(9);
              data[0] = 8;
              data.writeBigUInt64LE(BigInt(h.amount), 1);
              const direct = new Transaction({ feePayer: owner, recentBlockhash: blockhash }).add(
                new TransactionInstruction({ programId, data, keys: [
                  { pubkey: account, isSigner: false, isWritable: true },
                  { pubkey: mint, isSigner: false, isWritable: true },
                  { pubkey: owner, isSigner: true, isWritable: false },
                ] }), close,
              );
              const packet = direct.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
              const burnSigners = txSigners(packet);
              if (!burnSigners) throw Error("The locally compiled burn message is invalid.");
              burn = await simulate("burn", packet, burnSigners);
              if (simulation.sourceState === "empty") {
                const memo = new TransactionInstruction({
                  programId: new PublicKey(MEMO_PROGRAM), keys: [],
                  data: Buffer.from("last-bid:exit:v1:" + "0".repeat(64) + ":" + "1".repeat(88)),
                });
                const closeTx = new Transaction({ feePayer: owner, recentBlockhash: blockhash }).add(close, memo);
                const response = await request("close_fee", "getFeeForMessage", [
                  closeTx.serializeMessage().toString("base64"), { commitment, minContextSlot: minSlot },
                ]);
                closeFeeLamports = slotOf(response) === null ? null : lamports(record(response).value);
              }
            }
          }
          match = matchSource(await sourceRead());
        }
      }
      const gapMs = performance.now() - start;
      if (staleSlot || gapMs > MAX_GAP || Date.now() >= OBSERVATION_END) match = "stale";
      const result = classifyExecution({ target, eligibility: unsupported ? "unsupported" : "eligible", match, gapMs,
        order, simulation, burn, signers, depositLamports: h.deposit, closeFeeLamports });
      const p = order?.payload;
      rows.push({ walletHash: entry.walletHash, address, mint: h.mint, amount: h.amount, tokenProgram: h.tokenProgram,
        depositLamports: h.deposit, unsupported, startedAt, checkedAt: timestamp(), gapMs,
        slot: observations.findLast(o => o.slot !== null)?.slot ?? null, observations,
        order: order ? { status: order.status, router: p?.router ?? null, requestId: p?.requestId ?? null,
          inputMint: p?.inputMint ?? null, outputMint: p?.outputMint ?? null, inAmount: p?.inAmount ?? null,
          takerMatches: p?.taker === wallet, swapMode: p?.swapMode ?? null, embeddedFee: p?.platformFee ?? null,
          error: p?.errorCode ?? p?.errorMessage ?? p?.error ?? null } : null,
        signers: signers ? { required: signers.required, payer: signers.payer, keys: signers.keys } : null,
        simulation: simulation ?? null, sourceEndState: simulation?.sourceState ?? "not_observed",
        burnSimulation: burn ?? null, closeFeeLamports, result });
      if (observations.length && Date.now() < OBSERVATION_END) await delay(1100);
    }
  }
  return { schema: SCHEMA, mode: "mainnet-readonly", checkedAt: timestamp(), rpcOrigin,
    method: "Jupiter Swap v2 exact-in, excluding JupiterZ, versus direct SPL burn and close. Unsigned simulation only.",
    protocolCommit: registration.protocolCommit, enrollmentSha256: registration.sha256,
    enrollmentFrozenAt: registration.frozenAt, enrolled: registration.wallets.length,
    inventories: inventories.map(x => x.inventory),
    summary: summarizeExecution(rows, registration.wallets.map(w => w.walletHash)), rows };
}

async function main() {
  const [source, out, ...extra] = process.argv.slice(2);
  if (!source || !out || extra.length)
    throw Error("Usage: node scripts/execution-check.ts PRIVATE_ENROLLMENT.json NEW_PRIVATE_REPORT.json");
  const registration = await enrollment(source);
  if (Date.now() >= OBSERVATION_END) throw Error("The pre-registered observation window has ended.");
  const rpcUrl = process.env.MAINNET_RPC_URL || "https://api.mainnet-beta.solana.com";
  const key = process.env.JUPITER_API_KEY;
  if (!key) throw Error("Set JUPITER_API_KEY in the process environment.");
  const report = await writeStudy(out, () => collectStudy(registration, rpcUrl, key));
  console.log(JSON.stringify(report.summary, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  await main();
