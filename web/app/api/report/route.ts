import {confirmedReceipts} from '../../../lib/server/devnet.ts';
import {getEvidence,hasDurableEvidence} from '../../../lib/server/evidence-store.ts';
import {exitRecord} from '../../../lib/server/exit.ts';
import {exitDeps} from '../../../lib/server/exit-deps.ts';
import {reportHandler} from '../../../lib/server/report-handler.ts';

export const runtime='nodejs';
export const maxDuration=55;
const handler=reportHandler({confirmedReceipts,getEvidence,exits:{read:s=>exitRecord(s,exitDeps),durable:()=>hasDurableEvidence()}});
export const GET=handler;
export const POST=handler;
