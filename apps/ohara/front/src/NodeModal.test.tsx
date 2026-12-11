import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import App from './App';
import { NodeModal } from './components/NodeModal';
import type { Trail, TrailNode } from './types';

const DDD = /^Domain-Driven Design \(/;

// A work with a source that has neither url nor query: no call to action, so
// "Fechar" is the only focusable element in its modal.
const SOLO: TrailNode = {
  id: 'solo',
  type: 'book',
  label: 'Solo',
  year: 2001,
  sources: [{ sourceType: 'retail' }],
};
const SOLO_TRAIL: Trail = { trail: { id: 't', title: 'T', tags: [] }, nodes: [SOLO], edges: [] };

// Opens the modal the way a keyboard user does: focus the node, activate it.
function openFromNode(name: RegExp = DDD) {
  render(<App />);
  const node = screen.getByRole('button', { name });
  node.focus();
  fireEvent.click(node);
  return { node, dialog: screen.getByRole('dialog') };
}

function focusables(dialog: HTMLElement) {
  return Array.from(dialog.querySelectorAll<HTMLElement>('a[href], button:not([disabled])'));
}

describe('NodeModal source links', () => {
  it('never puts a javascript: or data: address in a link; such a source falls back to its search', () => {
    const risky: TrailNode = {
      id: 'risky',
      type: 'paper',
      label: 'Risky',
      year: 2000,
      sources: [
        { sourceType: 'free', url: 'javascript:alert(1)', query: 'risky paper' },
        { sourceType: 'retail', url: 'data:text/html,<script>alert(1)</script>' },
      ],
    };
    const trail: Trail = { trail: { id: 't', title: 'T', tags: [] }, nodes: [risky], edges: [] };
    render(<NodeModal node={risky} trail={trail} onClose={() => {}} onNavigate={() => {}} />);
    const hrefs = Array.from(screen.getByRole('dialog').querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['https://www.amazon.com.br/s?k=risky%20paper']);
  });
});

describe('NodeModal accessibility', () => {
  it('is labelled by its title', () => {
    const { dialog } = openFromNode();
    const labelledBy = dialog.getAttribute('aria-labelledby');
    expect(labelledBy).toBeTruthy();
    const title = document.getElementById(labelledBy!);
    expect(title?.tagName).toBe('H2');
    expect(title).toHaveTextContent('Domain-Driven Design');
    expect(screen.getByRole('dialog', { name: 'Domain-Driven Design' })).toBe(dialog);
  });

  it('moves focus into the dialog when it opens', () => {
    const { dialog } = openFromNode();
    expect(dialog).toHaveFocus();
  });

  it('closes on Escape and returns focus to the node that opened it', async () => {
    const { node } = openFromNode();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    // Focus comes back on close, not when the exit animation ends.
    expect(node).toHaveFocus();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('returns focus to the node when closed with the "Fechar" button', async () => {
    const { node } = openFromNode();
    const close = screen.getByRole('button', { name: 'Fechar' });
    close.focus();
    fireEvent.click(close);
    expect(node).toHaveFocus();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('wraps Tab from the last focusable element to the first', () => {
    const { dialog } = openFromNode();
    const items = focusables(dialog);
    expect(items.length).toBeGreaterThan(1);
    items[items.length - 1].focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(items[0]).toHaveFocus();
  });

  it('leaves Tab alone between focusable elements and on the dialog itself', () => {
    const { dialog } = openFromNode();
    // fireEvent returns false when a handler called preventDefault: only the
    // wrap-around cases may cancel Tab, the browser moves focus otherwise.
    expect(fireEvent.keyDown(dialog, { key: 'Tab' })).toBe(true);
    const items = focusables(dialog);
    expect(items.length).toBeGreaterThan(2);
    items[1].focus();
    expect(fireEvent.keyDown(items[1], { key: 'Tab' })).toBe(true);
    expect(fireEvent.keyDown(items[1], { key: 'Tab', shiftKey: true })).toBe(true);
    expect(items[1]).toHaveFocus();
  });

  it('wraps Shift+Tab from the first focusable element to the last', () => {
    const { dialog } = openFromNode();
    const items = focusables(dialog);
    items[0].focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });
    expect(items[items.length - 1]).toHaveFocus();
  });

  it('wraps Shift+Tab from the dialog itself to the last focusable element', () => {
    const { dialog } = openFromNode();
    expect(dialog).toHaveFocus();
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    const items = focusables(dialog);
    expect(items[items.length - 1]).toHaveFocus();
  });

  it('pulls focus back into the dialog when Tab is pressed from outside it', () => {
    const { node, dialog } = openFromNode();
    node.focus();
    fireEvent.keyDown(node, { key: 'Tab' });
    expect(focusables(dialog)[0]).toHaveFocus();
  });

  it('keeps the dialog open and focus inside when navigating to a connected work', async () => {
    const { node, dialog } = openFromNode();
    const link = dialog.querySelector<HTMLButtonElement>('.modal__conn button.link');
    expect(link).not.toBeNull();
    const target = link!.textContent!;
    link!.focus();
    fireEvent.click(link!);
    const next = screen.getByRole('dialog', { name: target });
    expect(next.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(node).toHaveFocus();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('lets clicks through to the page while the closing animation runs', async () => {
    openFromNode();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    // Still on screen, fading out, but no longer catching clicks meant for
    // the node behind it.
    await waitFor(() => {
      const dialog = document.querySelector<HTMLElement>('.modal');
      expect(dialog).not.toBeNull();
      expect(dialog!.style.pointerEvents).toBe('none');
      expect(dialog!.parentElement!.style.pointerEvents).toBe('none');
    });
  });

  it('keeps Tab and Shift+Tab on "Fechar" when it is the only focusable element', () => {
    render(<NodeModal node={SOLO} trail={SOLO_TRAIL} onClose={() => {}} onNavigate={() => {}} />);
    const dialog = screen.getByRole('dialog');
    const close = screen.getByRole('button', { name: 'Fechar' });
    expect(focusables(dialog)).toEqual([close]);
    close.focus();
    expect(fireEvent.keyDown(close, { key: 'Tab' })).toBe(false);
    expect(close).toHaveFocus();
    expect(fireEvent.keyDown(close, { key: 'Tab', shiftKey: true })).toBe(false);
    expect(close).toHaveFocus();
  });

  it('returns focus to the node on every close across 5 open/close cycles', async () => {
    render(<App />);
    const node = screen.getByRole('button', { name: DDD });
    const escape = () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    const closers = [
      escape,
      () => fireEvent.click(screen.getByRole('button', { name: 'Fechar' })),
      () => fireEvent.click(screen.getByRole('dialog').parentElement!),
      escape,
      escape,
    ];
    let cycles = 0;
    for (const close of closers) {
      node.focus();
      fireEvent.click(node);
      expect(screen.getByRole('dialog')).toHaveFocus();
      close();
      expect(node).toHaveFocus();
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      cycles++;
    }
    expect(cycles).toBe(5);
  });
});
