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

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

export const test = base.extend<{ networkGuard: void }>({
  networkGuard: [
    async ({ context, baseURL }, use) => {
      if (!baseURL) throw new Error('Network guard: baseURL is not set in playwright.config.ts.');
      const allowedOrigin = new URL(baseURL).origin;
      const allowedWebSocketOrigin = allowedOrigin.replace(/^http/, 'ws');
      const blocked: string[] = [];

      await context.route('**/*', (route) => {
        const request = route.request();
        // Exact comparison: a prefix test would let
        // http://127.0.0.1:4173.example.com through.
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
});

export const { Given, When, Then } = createBdd(test);
