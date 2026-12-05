/**
 * True when the app runs inside a frame (the portfolio embeds it in an
 * iframe). If reading `top` throws, the answer is "not known to be framed",
 * so nothing that depends on it is shown.
 */
export function isFramed(win: { self: unknown; top: unknown } = window): boolean {
  try {
    return win.self !== win.top;
  } catch {
    return false;
  }
}
