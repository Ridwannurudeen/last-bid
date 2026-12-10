import {confirmedReceipts} from '../../../lib/server/devnet.ts';
import {getEvidence} from '../../../lib/server/evidence-store.ts';
import {reportHandler} from '../../../lib/server/report-handler.ts';

export const runtime='nodejs';
export const maxDuration=55;
export const GET=reportHandler({confirmedReceipts,getEvidence});
