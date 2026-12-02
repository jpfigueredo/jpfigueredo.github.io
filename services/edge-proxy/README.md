# edge-proxy

Cloudflare Worker in front of the BFF (`services/bff-api`). It proxies
`/api/*` to `https://$BFF_HOST` and answers everything else itself.
Settings and the reasons for each are in `wrangler.toml`; behaviour is covered
by `test/worker.test.mjs`.

## Local development

```sh
cp .dev.vars.example .dev.vars   # then edit .dev.vars
yarn workspace edge-proxy dev    # wrangler dev, http://localhost:8787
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
- `/api/echo` answers 404 and is never proxied.
- Every `/api/` response (proxied or answered by the edge) and every non-OPTIONS
  response outside `/api/` gets
  `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`,
  `X-Content-Type-Options: nosniff` and `X-Frame-Options: DENY`.

## Checks

```sh
yarn workspace edge-proxy typecheck
yarn workspace edge-proxy test
```
