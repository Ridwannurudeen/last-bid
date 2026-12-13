import {pubkey} from '../../../src/core.ts';
// The query rules of GET /api/scan, kept apart from the route so they can be tested without the server.
export function scanQuery(params:URLSearchParams):{cursor:string|null;discover:'purchased'|null}|{error:string}{
  const cursor=params.get('cursor'),discover=params.get('discover');
  if(cursor!==null&&!pubkey(cursor))return {error:'Invalid wallet page cursor.'};
  if(discover!==null&&discover!=='purchased')return {error:'Unknown discovery mode.'};
  if(discover!==null&&cursor!==null)return {error:'Purchase discovery does not use a page cursor.'};
  return {cursor,discover};
}