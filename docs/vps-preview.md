# Protected VPS preview

Start with one direct Nginx ingress and one unprivileged Next.js process. The templates admit only loopback reviewers over HTTPS. The hostname is deliberately invalid. No domain, reviewer network, rate, provider expense, certificate request or deployment is approved by this document.

## Rehearse locally

Use a clean Linux checkout with Node 24.x at least 24.10, npm, Python 3, OpenSSL, systemd tools and Nginx with SSL, geo, map, proxy and limit_req. Keep dotenv files, keys, private artifacts and deployment settings out of the checkout and build environment. From the repository root run

```sh
node --version
nginx -V
npm run setup
npm run test:ci
systemd-analyze verify "$PWD/deploy/last-bid.service"
python3 deploy/check-ingress.py
```

The CI command runs the application suites, production build and local HTTP checks. The ingress check starts a separate unprivileged Nginx with a temporary certificate, loopback listeners and a disposable HTTP upstream. It exercises reviewer admission, trusted headers, Action preflight, body boundaries, private logging and rate groups without a wallet, Redis or provider calls. It does not activate the system unit or contact a certificate authority.

## Set admission limits

These are starting values for a small private preview. Each row has an independent per-peer bucket and a shared bucket across Nginx workers on this host. Both must admit the request. Bursts are extra immediate requests above the first. Query strings do not create new buckets.

| Group | Routes in precedence order | Per IP and burst | Host and burst |
| --- | --- | --- | --- |
| review | POST to /api/sell-tx, /api/actions/sell or /api/vault | 4/min + 1 | 12/min + 3 |
| market | /api/scan, /api/report, /api/evidence, /api/devnet and remaining /api/vault requests | 6/min + 2 | 24/min + 5 |
| read | Remaining /api/ routes including receipt polling, evidence by hash and Action metadata, plus /actions.json | 2/s + 12 | 20/s + 40 |

Pages and static assets bypass these API limits. A request throttled at Nginx receives 429 and a 15-second retry hint. The 4,096-byte body limit matches the application parser. The 90-second upstream read timeout measures inactivity and allows for the app's 60-second routes. Nginx never retries a submission. Next supplies Action CORS, version and chain headers. Edge-generated Action 413 and 429 responses also allow the origin.

Set final rates from expected reviewer concurrency, shared NATs, observed queue saturation, receipt polling and worst-case provider calls per admitted request. An accepted request can fan out to many RPC or market requests. Keep the application queues and shared Redis budgets in place across every worker and deployment. Verify provider headroom, ledger initialization, failure behavior and issuance gates in the [launch checklist](launch-checklist.md) before enabling paid data or transaction review.

## Stage only after owner approval

1. Confirm the exact release, FQDN, DNS, operator, reviewer IPs and rollback target. Check existing default hosts and SNI certificates on the shared server. This template assumes direct IPv4 ingress with no CDN, inherited real-IP rewriting or PROXY protocol. Do not publish an AAAA record until the corresponding IPv6 listeners and access rules have been tested. Never bind a specific public IP on port 443.
2. Build the full approved source tree on compatible Linux using the rehearsal steps. Retain the root shared source, `web/node_modules` and `web/.next` together under `/opt/last-bid/releases/<release>`. Point `/opt/last-bid/current` at that release. Give a dedicated non-login `last-bid` user and group read and traverse access only. Verify `/usr/bin/node` is the tested runtime. Keep port 3210 private and unused by other services.
3. Replace every occurrence of `last-bid.example.invalid` in staged copies of the [service](../deploy/last-bid.service) and [vhost](../deploy/last-bid.nginx.conf). Use the same HTTPS origin everywhere. Keep Mainnet enablement, attestors, provider credentials and operational signers absent. The unconfigured preview exercises examples and disabled Actions. Commission live data separately with approved server-only configuration and durable budgets.
4. Install the reviewed unit as root with mode 0644 at `/etc/systemd/system/last-bid.service`. Verify the installed unit, then run `systemctl daemon-reload` and `systemctl start last-bid`. Confirm the process binds only to `127.0.0.1:3210` and the homepage responds locally. Keep release files read-only. Reassess storage permissions if future features need persistent Next.js cache writes.
5. Include the vhost once inside Nginx's `http` context. Initially omit the entire HTTPS server block. Keep the maps and log format. Create `/var/www/last-bid-acme/.well-known/acme-challenge` and check a disposable challenge file over port 80. For each configuration change run `nginx -t` before `systemctl reload nginx`. With the approved hostname in `HOST`, obtain the certificate using `certbot certonly --webroot -w /var/www/last-bid-acme -d "$HOST"`. Never use the Nginx installer. Check the returned certificate paths and configure a tested renewal hook that validates Nginx before reload.
6. Restore the HTTPS block. Keep the loopback entries in `geo $lb_permitted`. Add only explicitly approved reviewer addresses as individual /32 entries. An allowlisted network grants every client on that network access. The proxy discards unlisted request headers, including cookies and authorization, and derives identity from the socket peer. An intermediate proxy or a future authenticated app requires a separate trust review.
7. Verify SNI on this and neighboring sites. Check an unapproved network receives 403, then check the approved browser, home example, vault, mapping and disabled Action from a fresh signed-out session. Verify GET and OPTIONS CORS, chain IDs and a malformed POST without connecting a wallet. External Blink fetchers may be outside the allowlist. Keep protection enabled. Enable service startup at boot only after acceptance.

## Privacy and rollback

Both servers log only a bounded method name, route group and status to `/var/log/nginx/last-bid.access.log`. Restrict access and rotate with a short approved retention period. Check inherited logs, the default vhost, Next output and journald separately. Even critical Nginx errors can include a URL, IP or request details. Use verbose traces only on isolated staging with synthetic inputs, restrict access and delete traces after diagnosis. Never publish raw logs.

If any gate fails, restrict reviewers to loopback, restore the previous tested vhost and validate before reloading. Restore the previous release symlink and unit, reload systemd if the unit changed, restart the service and repeat the local and SNI checks. On first installation disable the new vhost and stop the service. Preserve shared evidence and budgets throughout rollback.

See [Next.js self-hosting](https://nextjs.org/docs/app/guides/self-hosting), [Nginx request limits](https://nginx.org/en/docs/http/ngx_http_limit_req_module.html), [proxy headers and timeouts](https://nginx.org/en/docs/http/ngx_http_proxy_module.html) and [Certbot webroot](https://eff-certbot.readthedocs.io/en/stable/using.html#webroot).
