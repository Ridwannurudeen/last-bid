// Read-only mainnet proof. Unsigned simulations only (sigVerify: false); never signs or sends.
// From the repo root after npm run setup: node scripts/verify-proof.mjs [public-wallet]
import { createRequire } from "node:module";

const requireWeb = createRequire(new URL("../web/package.json", import.meta.url));
const { Connection, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } = requireWeb("@solana/web3.js");
const rpc = new Connection("https://api.mainnet-beta.solana.com", "confirmed");
const reference = "Be24Gbf5KisDk1LcWWZsBn8dvB816By7YzYF5zWZnRR6";
const pump = new PublicKey("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P");
const programs = [
  ["SPL Token", new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")],
  ["Token-2022", new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb")],
];
const minima = new Map();

function exact(n) {
  if (!Number.isSafeInteger(n) || n < 0) throw Error("Missing or inexact account lamports.");
  return BigInt(n);
}

async function minimum(size) {
  if (!minima.has(size)) {
    const n = exact(await rpc.getMinimumBalanceForRentExemption(size));
    if (!n) throw Error("No usable rent minimum for " + size + " bytes.");
    minima.set(size, n);
  }
  return minima.get(size);
}

const meta = (pubkey, isWritable, isSigner = false) => ({ pubkey, isSigner, isWritable });

async function simulate(wallet, instruction, account, context, before) {
  const { blockhash } = await rpc.getLatestBlockhash({ minContextSlot: context.slot });
  const message = new TransactionMessage({
    payerKey: wallet, recentBlockhash: blockhash, instructions: [instruction],
  }).compileToV0Message();
  const { value, context: at } = await rpc.simulateTransaction(new VersionedTransaction(message), {
    sigVerify: false, replaceRecentBlockhash: true, minContextSlot: context.slot,
    accounts: { encoding: "base64", addresses: [wallet.toBase58(), account.toBase58()] },
  });
  if (value.err) throw Error("Simulation failed: " + JSON.stringify(value.err));
  if (!value.accounts?.[0] || value.accounts.length !== 2) throw Error("Missing simulation account results.");
  const walletDelta = exact(value.accounts[0].lamports) - exact(before[0]?.lamports);
  const start = exact(before[1]?.lamports);
  const end = value.accounts[1] === null ? 0n : exact(value.accounts[1].lamports);
  const gross = start - end;
  console.log("  source %s -> %s; released %s gross; wallet change %s after fees (slots %s -> %s)",
    String(start), String(end), String(gross), String(walletDelta), context.slot, at.slot);
  if (value.fee != null && gross - exact(value.fee) !== walletDelta)
    throw Error("Wallet changed between read and simulation. Recheck before using these figures.");
  return { end, after: value.accounts[1] };
}

async function checkPump(wallet) {
  const [acc] = PublicKey.findProgramAddressSync([Buffer.from("user_volume_accumulator"), wallet.toBuffer()], pump);
  const [event] = PublicKey.findProgramAddressSync([Buffer.from("__event_authority")], pump);
  const { value, context } = await rpc.getMultipleAccountsInfoAndContext([wallet, acc]);
  console.log("pump.fun accumulator exists:", !!value[1]);
  if (!value[1]) return;
  if (!value[1].owner.equals(pump)) throw Error("Unexpected accumulator owner.");
  const close = new TransactionInstruction({
    programId: pump, data: Buffer.from([249, 69, 164, 218, 150, 103, 84, 138]),
    keys: [meta(wallet, true, true), meta(acc, true), meta(event, false), meta(pump, false)],
  });
  console.log("close_user_volume_accumulator alone, no swap:");
  const { end } = await simulate(wallet, close, acc, context, value);
  if (end !== 0n) throw Error("Accumulator still funded after simulated close.");
}

async function checkProgram(wallet, name, programId, totals) {
  // Read full data: Token-2022 account lengths vary, even within one wallet.
  const { value, context } = await rpc.getTokenAccountsByOwner(wallet, { programId });
  let deposits = 0n, surplus = 0n, above = 0, pick;
  for (const { pubkey, account } of value) {
    const amount = exact(account.lamports);
    const floor = await minimum(account.data.length);
    deposits += amount;
    if (amount <= floor) continue;
    surplus += amount - floor;
    above++;
    // Prefer a simple initialized, non-native token account for this simulation.
    if (account.data[108] === 1 && account.data.readUInt32LE(109) === 0 &&
        account.data.readUInt32LE(129) === 0 && (!pick || pubkey.toBase58() < pick.toBase58())) pick = pubkey;
  }
  console.log("%s at slot %s: %s accounts; deposits %s; above minimum %s on %s accounts",
    name, context.slot, value.length, String(deposits), String(surplus), above);
  totals.programs++;
  totals.accounts += value.length;
  totals.deposits += deposits;
  totals.surplus += surplus;
  totals.above += above;
  if (!pick) {
    console.log("  WithdrawExcessLamports skipped: no suitable surplus account.");
    return;
  }
  const pre = await rpc.getMultipleAccountsInfoAndContext([wallet, pick], { minContextSlot: context.slot });
  if (!pre.value[1]?.owner.equals(programId)) throw Error("Sample account changed since inventory.");
  const source = pre.value[1].data;
  const withdraw = new TransactionInstruction({
    programId, data: Buffer.from([38]),
    keys: [meta(pick, true), meta(wallet, true), meta(wallet, false, true)],
  });
  console.log("  WithdrawExcessLamports (%s bytes):", source.length);
  const { end, after } = await simulate(wallet, withdraw, pick, pre.context, pre.value);
  if (!after || end !== await minimum(source.length) || !source.equals(Buffer.from(after.data[0], "base64")))
    throw Error("Expected minimum deposit and unchanged token data.");
}

async function main() {
  if (process.argv.length > 3) throw Error("Usage: node scripts/verify-proof.mjs [public-wallet]");
  const wallet = new PublicKey(process.argv[2] ?? reference);
  console.log("Mainnet unsigned simulations | lamports |", new Date().toISOString());
  console.log("Current snapshots, not a replay of the 13 December bids. Gross surplus is not a payout.");
  const totals = { programs: 0, accounts: 0, deposits: 0n, surplus: 0n, above: 0 };
  try { await checkPump(wallet); }
  catch (error) { console.error("pump.fun:", error.message); process.exitCode = 1; }
  for (const [name, programId] of programs) {
    try { await checkProgram(wallet, name, programId, totals); }
    catch (error) { console.error(name + ":", error.message); process.exitCode = 1; }
  }
  if (totals.programs === programs.length) {
    console.log("Total: %s accounts; deposits %s; above minimum %s on %s accounts",
      totals.accounts, String(totals.deposits), String(totals.surplus), totals.above);
  }
  for (const [size, amount] of minima) console.log("Minimum for %s bytes: %s", size, String(amount));
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
