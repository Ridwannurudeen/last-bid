import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const config=readFileSync(new URL('../deploy/last-bid.nginx.conf',import.meta.url),'utf8');
const checks=readFileSync(new URL('../deploy/check-ingress.py',import.meta.url),'utf8');

test('report ingress accepts 16 KiB while other routes retain the 4096-byte ceiling',()=>{
  const report=config.match(/location = \/api\/report \{([\s\S]*?)\}/)?.[1];
  assert.ok(report,'The report route needs its own body limit');
  assert.match(report,/client_max_body_size 16k;/);
  assert.match(report,/client_body_buffer_size 16k;/);
  assert.equal(config.match(/client_max_body_size 4096;/g)?.length,1);
  assert.equal(config.match(/client_max_body_size/g)?.length,2);
  assert.match(report,/error_page 413 = @lb_report_large;/);
  assert.match(config,/location @lb_report_large \{[\s\S]*?return 413 '\{"message":"Request body exceeds 16384 bytes\."\}';/);
});

test('report ingress inherits the existing proxy and rate protections',()=>{
  const proxy=config.search(/    location \/ \{\r?\n        limit_req/);
  const report=config.indexOf('        location = /api/report {');
  const busy=config.indexOf('    location @lb_busy {');
  assert.ok(proxy>=0&&report>proxy&&report<busy,'The report override belongs inside the protected proxy location');
  const reportBody=config.match(/location = \/api\/report \{([\s\S]*?)\}/)?.[1];
  assert.match(reportBody??'',/proxy_pass http:\/\/127\.0\.0\.1:3210;/);
  assert.match(reportBody??'',/error_page 429 = @lb_busy;/);
  assert.equal(config.match(/proxy_pass http:\/\/127\.0\.0\.1:3210;/g)?.length,2);
  assert.match(config,/proxy_pass_request_headers off;/);
  assert.match(config,/proxy_next_upstream off;/);
  assert.match(config,/if \(\$lb_permitted = 0\) \{ return 403; \}/);
});

test('executable ingress checks cover both route limits and report protections',()=>{
  assert.match(checks,/request\("\/api\/report", 413, "POST", body=b"x"\*16385\)/);
  assert.match(checks,/request\("\/api\/report", 200, "POST", body=b"x"\*16384\)/);
  assert.match(checks,/request\("\/api\/actions\/sell", 413, "POST", body=b"x"\*4097\)/);
  assert.match(checks,/request\("\/api\/sell-tx", 200, "POST", body=b"x"\*4096\)/);
  assert.match(checks,/request\("\/api\/report", 403, ip=8\)/);
  assert.match(checks,/request\("\/api\/report", 429, ip=5\)/);
});
