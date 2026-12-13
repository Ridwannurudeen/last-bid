import test from 'node:test';
import assert from 'node:assert/strict';
import {scanQuery} from '../lib/server/scan-query.ts';

const wallet='Be24Gbf5KisDk1LcWWZsBn8dvB816By7YzYF5zWZnRR6';
const q=(query:string)=>scanQuery(new URLSearchParams(query));
test('scan query: unknown discovery modes and discovery with a cursor are rejected',()=>{
  assert.deepEqual(q('wallet='+wallet+'&discover=other'),{error:'Unknown discovery mode.'});
  assert.deepEqual(q('wallet='+wallet+'&discover=purchased&cursor='+wallet),{error:'Purchase discovery does not use a page cursor.'});
  assert.deepEqual(q('wallet='+wallet+'&cursor=nope'),{error:'Invalid wallet page cursor.'});
  assert.deepEqual(q('wallet='+wallet+'&discover='),{error:'Unknown discovery mode.'});
});
test('scan query: plain pages, cursor pages and purchase discovery pass',()=>{
  assert.deepEqual(q('wallet='+wallet),{cursor:null,discover:null});
  assert.deepEqual(q('wallet='+wallet+'&cursor='+wallet),{cursor:wallet,discover:null});
  assert.deepEqual(q('wallet='+wallet+'&discover=purchased'),{cursor:null,discover:'purchased'});
});