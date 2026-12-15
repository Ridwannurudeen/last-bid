import { pubkey } from '../../../../src/core.ts';
import { discoverWalletYearRecords } from '../../../lib/server/exit.ts';
import { exitDepsForSignal } from '../../../lib/server/exit-deps.ts';
import { unavailable } from '../../../lib/server/market.ts';
import { previewAllowance } from '../../../lib/server/preview-budget.ts';

export const runtime = 'nodejs';
export const maxDuration = 30;
const headers = { 'cache-control': 'no-store' };

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const wallet = (params.get('wallet') ?? '').trim();
  const yearRaw = (params.get('year') ?? '').trim();
  const year = /^\d{4}$/.test(yearRaw) ? Number(yearRaw) : NaN;
  if (!pubkey(wallet)) return unavailable('Enter a valid Solana wallet address.', 400);
  if (!Number.isInteger(year) || year < 2020 || year > 2100)
    return unavailable('Enter a valid calendar year (2020 to 2100).', 400);
  if (!previewAllowance(wallet, req.headers.get('x-real-ip')))
    return unavailable('Too many requests. Try again in a few seconds.', 429);
  try {
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(25_000)]);
    const result = await discoverWalletYearRecords({ wallet, year }, exitDepsForSignal(signal), signal);
    return Response.json(result, { headers });
  } catch (e) {
    return unavailable(
      e instanceof Error ? e.message : 'Could not scan wallet history.',
      503,
    );
  }
}
