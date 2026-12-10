import { STATUS_CODES } from 'node:http';
import express from 'express';
import cors from 'cors';

// The only origin allowed in production: the GitHub Pages site. Compared as an
// exact string, so no other *.github.io page (or github.io itself) gets in.
export const PAGES_ORIGIN = 'https://jpfigueredo.github.io';
// Local dev servers on any port, only when NODE_ENV is exactly `development`.
// Anchored at both ends: http://evil.localhost:3000 and
// https://notlocalhost:8443 do not match. No `g` flag (stateful test()).
const DEV_ORIGIN = /^http:\/\/localhost:\d{1,5}$/;

// Origins that get Access-Control-Allow-Origin back. Every other origin gets
// no CORS header (the browser blocks the read). The cors package adds
// `Vary: Origin` to every response, allowed or not.
export function allowedOrigins(env) {
  return env === 'development' ? [PAGES_ORIGIN, DEV_ORIGIN] : [PAGES_ORIGIN];
}

// Methods offered in a CORS preflight: the only routes are GET (and HEAD).
const CORS_METHODS = ['GET', 'HEAD'];

// On every response, including 404s and errors. The API serves only JSON, so
// the CSP allows nothing to load and no page to frame it.
function securityHeaders(_req, res, next) {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  next();
}

// JSON 404 that does not echo the path back.
export function notFound(_req, res) {
  res.status(404).json({ error: STATUS_CODES[404] });
}

// Error handler that never sends err.stack or err.message, whatever NODE_ENV
// is (Express's default handler sends the stack outside production). 4xx are
// logged as one line without a stack; 5xx are logged with the stack (server
// log only). `log` gets one string per error.
// Logged instead when an error cannot be described (String(err) throws for an
// object without a prototype, a getter can throw, the logger can fail).
const UNDESCRIBED_ERROR = 'bff-api: error that could not be described';

// The HTTP status for `err`: its own status if it is an integer in 400-599,
// else 500. Reading it must not throw (a getter could).
function statusOf(err) {
  try {
    const raw = err?.status ?? err?.statusCode;
    return Number.isInteger(raw) && raw >= 400 && raw <= 599 ? raw : 500;
  } catch {
    return 500;
  }
}

function describe(err, status) {
  if (status < 500) {
    // body-parser sets `type` (e.g. entity.parse.failed); never the message,
    // it can quote the request body.
    const type = typeof err?.type === 'string' ? err.type : 'client_error';
    return JSON.stringify({ status, type });
  }
  return err?.stack ?? String(err);
}

export function errorHandler(log = console.error) {
  // Express tells error handlers apart by their four parameters.
  return (err, req, res, _next) => {
    const status = statusOf(err);
    // Nothing in here may throw: Express would pass that error on to its
    // default handler, which sends the stack outside production.
    try {
      log(describe(err, status));
    } catch {
      try {
        log(UNDESCRIBED_ERROR);
      } catch {
        // The logger itself failed; the client still gets its answer.
      }
    }
    if (res.headersSent) {
      // Too late for a clean answer: drop the connection.
      req.socket.destroy();
      return;
    }
    res.status(status).json({ error: STATUS_CODES[status] ?? 'Error' });
  };
}

// The value of query parameter `name` when it is a single string, else
// undefined. With the simple parser a value is a string, or an array of
// strings when the key is repeated (?a=1&a=2); a repeated key counts as
// missing, so routes fall back to their default.
export function queryParam(req, name) {
  const value = req.query[name];
  return typeof value === 'string' ? value : undefined;
}

// Builds the Express app without listening, so tests can start it on a free
// port. src/index.js listens on PORT.
//   env: NODE_ENV to apply (the dev origins are allowed only in development).
//   log: where errors are logged (one string per error).
export function createApp({ env = process.env.NODE_ENV, log = console.error } = {}) {
  const app = express();
  app.disable('x-powered-by');
  // Node's querystring instead of qs ('extended', the Express 4 default):
  // ?a[b]=1 stays the literal key `a[b]` instead of becoming an object, and
  // ?[_method]=x does not create `_method`. Read values with queryParam().
  // Keep this before the first app.use(): Express 4 builds its router (and the
  // query middleware) on the first use, and a later set is silently ignored.
  app.set('query parser', 'simple');
  app.use(securityHeaders);
  app.use(cors({ origin: allowedOrigins(env), methods: CORS_METHODS }));
  // No route reads a request body, so there is no express.json() here. A
  // route that needs one mounts it itself: app.post(path, express.json(), ...).

  // Health
  app.get('/health', (_req, res) => res.json({ status: 'ok', version: '1.0.0-beta.1' }));
  app.get('/api/health', (_req, res) => res.json({ ok: true }));

  // Kafka Viz simulated state
  app.get('/api/kafka-viz/state', (_req, res) => {
    const scenario = queryParam(_req, 'scenario') || 'single-broker';

    const singleBroker = {
      scenario: 'single-broker',
      brokers: [
        {
          id: 'broker-0', host: 'kafka-0:9092', isLeader: true,
          partitions: [
            { id: 0, topic: 'user-events', leader: 'broker-0', replicas: ['broker-0'], logSize: 42 },
            { id: 1, topic: 'user-events', leader: 'broker-0', replicas: ['broker-0'], logSize: 37 },
            { id: 2, topic: 'user-events', leader: 'broker-0', replicas: ['broker-0'], logSize: 55 },
          ],
        },
      ],
      producers: [{ id: 'prod-0', topic: 'user-events', partitionStrategy: 'round-robin' }],
      consumers: [{ id: 'cons-0', groupId: 'my-group', topic: 'user-events', assignedPartitions: [0, 1, 2], lag: 3 }],
    };

    const multiBroker = {
      scenario: 'multi-broker',
      brokers: [
        {
          id: 'broker-0', host: 'kafka-0:9092', isLeader: true,
          partitions: [
            { id: 0, topic: 'orders', leader: 'broker-0', replicas: ['broker-0', 'broker-1'], logSize: 120 },
            { id: 1, topic: 'orders', leader: 'broker-0', replicas: ['broker-0', 'broker-2'], logSize: 98 },
          ],
        },
        {
          id: 'broker-1', host: 'kafka-1:9092', isLeader: false,
          partitions: [
            { id: 2, topic: 'orders', leader: 'broker-1', replicas: ['broker-1', 'broker-0'], logSize: 110 },
          ],
        },
        {
          id: 'broker-2', host: 'kafka-2:9092', isLeader: false,
          partitions: [],
        },
      ],
      producers: [
        { id: 'prod-0', topic: 'orders', partitionStrategy: 'key-hash' },
        { id: 'prod-1', topic: 'orders', partitionStrategy: 'key-hash' },
      ],
      consumers: [
        { id: 'cons-0', groupId: 'order-processors', topic: 'orders', assignedPartitions: [0], lag: 0 },
        { id: 'cons-1', groupId: 'order-processors', topic: 'orders', assignedPartitions: [1], lag: 5 },
        { id: 'cons-2', groupId: 'order-processors', topic: 'orders', assignedPartitions: [2], lag: 2 },
      ],
    };

    const state = scenario === 'multi-broker' ? multiBroker : singleBroker;
    res.json(state);
  });

  app.use(notFound);
  app.use(errorHandler(log));

  return app;
}
