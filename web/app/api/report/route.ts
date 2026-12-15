import {confirmedReceipts} from '../../../lib/server/devnet.ts';
import {readArchivedEvidence,hasDurableEvidence} from '../../../lib/server/evidence-store.ts';
import {exitRecord} from '../../../lib/server/exit.ts';
import {exitDepsForSignal} from '../../../lib/server/exit-deps.ts';
import {reportHandler} from '../../../lib/server/report-handler.ts';

export const runtime='nodejs';
export const maxDuration=55;
const handler=reportHandler({
  confirmedReceipts,
  getEvidence:(id,signal)=>readArchivedEvidence(id,undefined,undefined,signal),
  exits:{
    read:(signature,signal)=>exitRecord(signature,exitDepsForSignal(signal)),
    rpc:(method,params,signal)=>exitDepsForSignal(signal).rpc(method,params),
    durable:()=>hasDurableEvidence(),
  },
});
export const GET=handler;
export const POST=handler;
