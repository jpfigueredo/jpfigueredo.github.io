import { useSyncExternalStore } from 'react';

// Minimal hash router over the History API.
//
// Every entry the app writes carries history.state = { ohara: 'base' | 'layer' }.
// A "layer" (a work's dialog, a dossier part) sits on top of the trail: opening
// one from the trail pushes an entry, moving between layers replaces it, and
// closing goes back when the current entry is a layer this app wrote, or
// replaces it with the trail otherwise. So "back" from any work lands on the
// trail, never on the previous work.

export type EntryKind = 'base' | 'layer';

export interface RouterSnapshot {
  hash: string;
  /** A back() to leave the current layer was issued and has not landed yet. */
  closing: boolean;
}

// If the popstate of a back() never comes (the traversal moved another frame
// of the tab, say), stop waiting and replace the entry with the trail.
const CLOSE_TIMEOUT_MS = 1000;

const listeners = new Set<() => void>();
let closing = false;
// A navigation asked for while a back() is on its way: run once it lands.
let pending: (() => void) | undefined;
let closeTimer: ReturnType<typeof setTimeout> | undefined;
let snapshot: RouterSnapshot = { hash: '', closing: false };

function entryKind(): EntryKind | undefined {
  const state: unknown = window.history.state;
  if (typeof state !== 'object' || state === null) return undefined;
  const kind = (state as { ohara?: unknown }).ohara;
  return kind === 'base' || kind === 'layer' ? kind : undefined;
}

function emit() {
  for (const listener of [...listeners]) listener();
}

function settle() {
  closing = false;
  clearTimeout(closeTimer);
  closeTimer = undefined;
}

function runPending() {
  const next = pending;
  pending = undefined;
  next?.();
}

function onHistoryChange() {
  settle();
  emit();
  runPending();
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) {
    window.addEventListener('popstate', onHistoryChange);
    window.addEventListener('hashchange', onHistoryChange);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      window.removeEventListener('popstate', onHistoryChange);
      window.removeEventListener('hashchange', onHistoryChange);
      settle();
      pending = undefined;
    }
  };
}

function getSnapshot(): RouterSnapshot {
  const hash = window.location.hash;
  if (snapshot.hash !== hash || snapshot.closing !== closing) snapshot = { hash, closing };
  return snapshot;
}

export function useRouter(): RouterSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot);
}

function push(hash: string, kind: EntryKind) {
  window.history.pushState({ ohara: kind }, '', hash);
  emit();
}

function replace(hash: string, state: unknown) {
  window.history.replaceState(state, '', hash);
  emit();
}

/** Goes to a screen that is not a layer (the start, a trail). */
export function go(hash: string) {
  if (closing) {
    pending = () => go(hash);
    return;
  }
  push(hash, 'base');
}

/**
 * Opens a layer: a new entry from the trail, the same entry from another
 * layer. `fromLayer` says a layer is on screen now: its entry may carry no
 * state (an address typed by hand), and it must still be replaced, not
 * stacked, or closing would land on the first layer again.
 */
export function openLayer(hash: string, fromLayer = false) {
  if (closing) {
    // Once the back() lands the trail is on screen: open from there.
    pending = () => openLayer(hash);
    return;
  }
  if (fromLayer || entryKind() === 'layer') {
    replace(hash, { ohara: 'layer' });
  } else {
    push(hash, 'layer');
  }
}

/**
 * Leaves the current layer for `baseHash`. While a back() is on its way, new
 * calls are ignored: two quick closes must not go back twice (out of the app).
 */
export function closeLayer(baseHash: string) {
  // A second close while one is on its way is dropped, not queued.
  if (closing) return;
  if (entryKind() !== 'layer') {
    replace(baseHash, { ohara: 'base' });
    return;
  }
  closing = true;
  closeTimer = setTimeout(() => {
    settle();
    replace(baseHash, { ohara: 'base' });
    runPending();
  }, CLOSE_TIMEOUT_MS);
  emit();
  window.history.back();
}

/**
 * On a direct entry into a layer (a link to a work opened in a new tab), puts
 * the trail under it: the entry becomes `baseHash` and the requested address
 * is pushed back as a layer, so "back" lands on the trail, not outside the
 * app. Does nothing when the entry was already written by the app (a reload,
 * or the second effect run of StrictMode).
 */
export function ensureBaseUnderLayer(baseHash: string) {
  if (entryKind() !== undefined) return;
  const requested = window.location.hash;
  window.history.replaceState({ ohara: 'base' }, '', baseHash);
  window.history.pushState({ ohara: 'layer' }, '', requested);
  emit();
}
