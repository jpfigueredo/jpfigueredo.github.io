import type { APIRequestContext, ConsoleMessage, WebError } from '@playwright/test';
import { createBdd, test as base } from 'playwright-bdd';

// Network guard, an automatic fixture of every scenario. The suite runs
// against the local build only: a request to any other origin is aborted and
// fails the scenario, with its URL in the error. This keeps the end-to-end
// tests hermetic and catches a page (or an iframe) that still points at the
// published site. It is a correctness check, not a security boundary: the
// code in the browser comes from the same change as this file.
//
// Layers:
//   1. `serviceWorkers: 'block'` (playwright.config.ts): a request a Service
//      Worker handles would not reach route().
//   2. context.route(): exact origin match. On the context, not the page, so
//      popups and iframes are covered from their first request.
//   3. context.routeWebSocket(): WebSockets have their own interception API.
//   4. `--host-resolver-rules` (playwright.config.ts): below all of the above,
//      every host name but the local server resolves to "not found".
//   5. API requests are refused: the `request` fixture, page.request and
//      context.request send HTTP from Node, outside the browser and so
//      outside layers 1 to 4.
//
// Known gaps (nothing in the fronts uses these today):
//   - a page.route('**/*', (r) => r.continue()) in a step wins over this
//     guard, because page routes run before context routes. Steps must not
//     route the page to the network; a mock answers with route.fulfill().
//   - fetch and WebSocket from a SharedWorker, and WebSocket from a dedicated
//     Worker, do not go through route() or routeWebSocket(). Only layer 4
//     applies to them. No front creates a worker.
//   - Node code in a step (its own fetch, or request.newContext() imported
//     from @playwright/test) is outside every layer. Steps drive the page.

const API_REQUEST_ERROR =
  'Network guard: use the page; API requests (request, page.request, context.request) run in Node and bypass the network guard.';

// The APIRequestContext methods that send a request. dispose(), tracing and
// storageState() stay usable: Playwright calls them when it closes the
// context and records a trace.
const API_REQUEST_METHODS = new Set(['fetch', 'get', 'head', 'post', 'put', 'patch', 'delete']);

function refuseApiRequests(api: APIRequestContext): APIRequestContext {
  return new Proxy(api, {
    get(target, property) {
      if (typeof property === 'string' && API_REQUEST_METHODS.has(property)) {
        return async () => {
          throw new Error(API_REQUEST_ERROR);
        };
      }
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

// Script error guard, the other automatic fixture of every scenario: an
// uncaught exception (Playwright's `weberror`, an unhandled promise rejection
// included) or a console.error, in any page of the context, iframes and
// popups included, fails the scenario, with each message and where it came
// from. A module that throws, or a chunk that fails to load, shows up here
// even when the page still renders enough for the other steps to pass. There
// is no allowlist: an error the site logs on every load is a defect to fix in
// the site, not noise to filter here. Warnings and other console levels are
// not checked.
//
// A request the network guard blocks is reported here too, as a console.error
// "net::ERR_BLOCKED_BY_CLIENT", so both guards fail together. That is
// expected: the fix is to stop the request, not to filter the message.
//
// Before it checks, the teardown waits for one animation frame in every frame
// of every page, so an error thrown by a timer or a frame callback that the
// last step set off is caught too. An error that comes later than that (a
// longer timer, a slow response) is not.
export interface ScriptErrors {
  /** What was reported so far, one line per error (a copy). */
  readonly list: readonly string[];
}

function at(location: { url: string; line: number; column: number }): string {
  // 0-based in Playwright; 1-based like a browser's devtools.
  return location.url ? ` (${location.url}:${location.line + 1}:${location.column + 1})` : '';
}

// For a thrown value that is not an Error (`throw 'x'`, `Promise.reject()`),
// Playwright gives an Error with no name and no stack whose message is
// String(value): its type is not available, so the line says only that it was
// not an Error.
function describeWebError(webError: WebError): string {
  const error = webError.error();
  const what =
    error.name === '' && !error.stack
      ? `uncaught non-Error value: ${error.message}`
      : `uncaught ${error.name}: ${error.message}`;
  return `${what}${at(webError.location())}`;
}

function describeConsoleError(message: ConsoleMessage): string {
  return `console.error: ${message.text()}${at(message.location())}`;
}

export const test = base.extend<{ networkGuard: void; scriptErrors: ScriptErrors }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires a destructuring pattern
  request: async ({}, _use) => {
    throw new Error(API_REQUEST_ERROR);
  },

  networkGuard: [
    async ({ context, baseURL }, use) => {
      if (!baseURL) throw new Error('Network guard: baseURL is not set in playwright.config.ts.');
      const allowedOrigin = new URL(baseURL).origin;
      const allowedWebSocketOrigin = allowedOrigin.replace(/^http/, 'ws');
      const blocked: string[] = [];

      // A page copies context.request when it is created; popups included.
      context.request = refuseApiRequests(context.request);
      for (const page of context.pages()) page.request = context.request;
      context.on('page', (page) => {
        page.request = context.request;
      });

      await context.route('**/*', (route) => {
        const request = route.request();
        // Exact comparison. A prefix test would let through
        // http://127.0.0.1:41730/ and http://127.0.0.1:4173@evil.example/
        // (whose origin is http://evil.example).
        if (originOf(request.url()) === allowedOrigin) return route.fallback();
        blocked.push(`${request.method()} ${request.url()}`);
        return route.abort('blockedbyclient');
      });

      await context.routeWebSocket(
        (url) => url.origin !== allowedWebSocketOrigin,
        (ws) => {
          blocked.push(`WebSocket ${ws.url()}`);
          return ws.close();
        },
      );

      await use();

      if (blocked.length > 0) {
        throw new Error(
          `Network guard: blocked ${blocked.length} request(s) outside ${allowedOrigin}:\n` +
            blocked.map((entry) => `  ${entry}`).join('\n'),
        );
      }
    },
    { auto: true },
  ],

  scriptErrors: [
    async ({ context }, use) => {
      const list: string[] = [];
      // On the context, not the page: popups are covered too, and a page's
      // events include those of its iframes.
      context.on('weberror', (webError) => list.push(describeWebError(webError)));
      context.on('console', (message) => {
        if (message.type() === 'error') list.push(describeConsoleError(message));
      });

      // A copy on every read: a step cannot empty the list the teardown checks.
      await use({
        get list() {
          return [...list];
        },
      });

      // One animation frame in every frame of every page; in practice the
      // timers already due run before it. A frame that is gone (or a page
      // that closed) has nothing left to report.
      await Promise.all(
        context
          .pages()
          .flatMap((page) => page.frames())
          .map((frame) =>
            frame
              .evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
              .catch(() => {}),
          ),
      );

      if (list.length > 0) {
        throw new Error(
          `Script errors: ${list.length} uncaught exception(s) or console.error message(s):\n` +
            list.map((entry) => `  ${entry}`).join('\n'),
        );
      }
    },
    { auto: true },
  ],
});

export const { Given, When, Then } = createBdd(test);
