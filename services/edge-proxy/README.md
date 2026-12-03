# edge-proxy

Cloudflare Worker in front of the BFF (`services/bff-api`). It proxies the
BFF routes listed in `API_ROUTES` (`src/index.ts`) to `https://$BFF_HOST` and
answers everything else itself.
Settings and the reasons for each are in `wrangler.toml`; behaviour is covered
by `test/worker.test.mjs`.

## Local development

```sh
cd services/edge-proxy
cp .dev.vars.example .dev.vars   # then edit .dev.vars
yarn dev                         # wrangler dev, http://localhost:8787
```

`.dev.vars` is git-ignored and `wrangler deploy` does not upload it. Put local
values and any local secret there, never in `wrangler.toml` or
`.dev.vars.example` (both are committed). Production values come from the
deploy workflow (`.github/workflows/edge-proxy.yml`).

| Variable | Meaning |
|---|---|
| `BFF_HOST` | BFF host name, optionally with a port. Missing, invalid or a placeholder: `/api/` answers 503 and nothing is proxied. |
| `DEV_ALLOW_LOCALHOST_ORIGIN` | `true` lets `http://localhost`, `http://127.0.0.1` and `http://[::1]` (any port) read `/api/` responses. Ignored unless the Worker itself runs on a loopback host, so it has no effect on a deployed Worker. |

## Response rules

- CORS: only `https://jpfigueredo.github.io` (exact scheme, host and port) gets
  `Access-Control-Allow-Origin`, with its own value. Every `Access-Control-*`
  header from the BFF is dropped, and every `/api/` response carries
  `Vary: Origin`.
- Routes: only the exact paths in `API_ROUTES` reach the BFF, and only with
  the methods listed there for each (today GET and HEAD). Any other `/api/`
  path (`/api/echo` included, in any spelling) answers 404 at the edge; any
  other method on a route answers 405 with `Allow`. OPTIONS on a route is the
  CORS preflight: the edge answers 204 itself and does not proxy it.
- Every response gets
  `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`,
  `X-Content-Type-Options: nosniff` and `X-Frame-Options: DENY`.

## Checks

```sh
yarn workspace edge-proxy typecheck
yarn workspace edge-proxy test
```
