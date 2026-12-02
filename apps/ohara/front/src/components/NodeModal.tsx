import { useEffect, useId, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import type { Trail, TrailNode, Source } from '../types';
import { connections } from '../domain/graph';
import { INSTANT, usePrefersInstantMotion } from '../motion';

const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Keeps keyboard focus inside the dialog while it is open: Tab on the last
 * focusable element goes to the first, Shift+Tab on the first (or on the
 * dialog itself) goes to the last, and Tab from anywhere outside comes back in.
 */
function trapTab(e: KeyboardEvent, dialog: HTMLElement) {
  const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE));
  if (items.length === 0) {
    e.preventDefault();
    dialog.focus();
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  if (!(active instanceof Node) || !dialog.contains(active)) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  } else if (e.shiftKey && (active === first || active === dialog)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first.focus();
  }
}

function ctaFor(s: Source): { label: string; href: string; kind: string } | null {
  if (s.sourceType === 'free' && s.url) {
    return { label: 'Ler fonte oficial', href: s.url, kind: 'free' };
  }
  if (s.url) {
    return { label: 'Ver na fonte', href: s.url, kind: 'retail' };
  }
  if (s.query) {
    // Plain search link with no affiliate tag: if one is added, it belongs in
    // config, so the link and its tracking can change without a code change.
    return {
      label: 'Adquirir na Amazon',
      href: `https://www.amazon.com.br/s?k=${encodeURIComponent(s.query)}`,
      kind: 'retail',
    };
  }
  return null;
}

export function NodeModal({
  node,
  trail,
  onClose,
  onNavigate,
}: {
  node: TrailNode | null;
  trail: Trail;
  onClose: () => void;
  onNavigate: (id: string) => void;
}) {
  const label = (id: string) => trail.nodes.find((n) => n.id === id)?.label ?? id;
  const conn = node ? connections(node.id, trail) : { references: [], referencedBy: [] };
  const instant = usePrefersInstantMotion();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  const open = node !== null;
  const nodeId = node?.id;

  // While open: Esc closes, Tab stays inside. On close, focus goes back to
  // whatever had it when the dialog opened (the node that was activated).
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKeyDown = (e: KeyboardEvent) => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
      } else if (e.key === 'Tab') {
        trapTab(e, dialog);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      opener?.focus();
    };
  }, [open]);

  // Focus the dialog when it opens and when it switches to another work, so
  // the new title is announced and focus never falls back to the page.
  useEffect(() => {
    if (nodeId !== undefined) dialogRef.current?.focus();
  }, [nodeId]);

  // The exit targets set pointer-events: none, so the fading modal and scrim
  // do not swallow a click on the page behind them (e.g. on another node).
  return (
    <AnimatePresence>
      {node ? (
        <motion.div
          className="scrim"
          onClick={onClose}
          initial={instant ? false : { opacity: 0 }}
          animate={{ opacity: 1, pointerEvents: 'auto' }}
          exit={{ opacity: 0, pointerEvents: 'none' }}
          transition={instant ? INSTANT : undefined}
        >
          <motion.div
            ref={dialogRef}
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
            initial={instant ? false : { scale: 0.94, y: 14, opacity: 0 }}
            animate={{ scale: 1, y: 0, opacity: 1, pointerEvents: 'auto' }}
            exit={{ scale: 0.96, opacity: 0, pointerEvents: 'none' }}
            transition={instant ? INSTANT : { type: 'spring', stiffness: 320, damping: 28 }}
          >
            <button className="modal__close" onClick={onClose} aria-label="Fechar">
              ✕
            </button>

            <div className="modal__head">
              <span className="modal__year">{node.year}</span>
              <h2 id={titleId} className="modal__title">
                {node.label}
              </h2>
              {node.author ? <p className="modal__author">{node.author}</p> : null}
              {node.tags ? (
                <div className="modal__tags">
                  {node.tags.map((t) => (
                    <span key={t} className="chip">
                      {t}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>

            {conn.references.length + conn.referencedBy.length > 0 ? (
              <div className="modal__section">
                <h3>Nesta trilha</h3>
                {conn.references.length > 0 ? (
                  <p className="modal__conn">
                    <span className="modal__conn-label">Vem de:</span>{' '}
                    {conn.references.map((id) => (
                      <button key={id} className="link" onClick={() => onNavigate(id)}>
                        {label(id)}
                      </button>
                    ))}
                  </p>
                ) : null}
                {conn.referencedBy.length > 0 ? (
                  <p className="modal__conn">
                    <span className="modal__conn-label">Leva a:</span>{' '}
                    {conn.referencedBy.map((id) => (
                      <button key={id} className="link" onClick={() => onNavigate(id)}>
                        {label(id)}
                      </button>
                    ))}
                  </p>
                ) : null}
              </div>
            ) : null}

            {node.explainers && node.explainers.length > 0 ? (
              <div className="modal__section">
                <h3>Entenda antes · rampas p/ iniciantes</h3>
                <div className="modal__sources">
                  {node.explainers.map((ex, i) => {
                    const href =
                      ex.url ??
                      (ex.query
                        ? `https://www.amazon.com.br/s?k=${encodeURIComponent(ex.query)}`
                        : undefined);
                    return (
                      <div key={i} className="source">
                        <span className="tag tag--explainer">{ex.kind}</span>
                        <span className="source__note">
                          {ex.label}
                          {ex.author ? ` — ${ex.author}` : ''}
                        </span>
                        {href ? (
                          <a
                            className={`btn btn--${ex.sourceType === 'free' ? 'free' : 'retail'}`}
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {ex.sourceType === 'free' ? 'Abrir' : 'Adquirir'}
                          </a>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <div className="modal__section">
              <h3>Fontes</h3>
              <div className="modal__sources">
                {node.sources.map((s, i) => {
                  const cta = ctaFor(s);
                  return (
                    <div key={i} className="source">
                      <span className={`tag tag--${s.sourceType === 'free' ? 'free' : 'retail'}`}>
                        {s.sourceType === 'free' ? 'fonte livre' : 'adquirir'}
                      </span>
                      {s.note ? <span className="source__note">{s.note}</span> : null}
                      {cta ? (
                        <a
                          className={`btn btn--${cta.kind}`}
                          href={cta.href}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {cta.label}
                        </a>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
