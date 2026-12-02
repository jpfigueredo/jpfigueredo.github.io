import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import App from './App';

const DDD = /^Domain-Driven Design \(/;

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
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(node).toHaveFocus();
  });

  it('returns focus to the node when closed with the "Fechar" button', async () => {
    const { node } = openFromNode();
    const close = screen.getByRole('button', { name: 'Fechar' });
    close.focus();
    fireEvent.click(close);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(node).toHaveFocus();
  });

  it('wraps Tab from the last focusable element to the first', () => {
    const { dialog } = openFromNode();
    const items = focusables(dialog);
    expect(items.length).toBeGreaterThan(1);
    items[items.length - 1].focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(items[0]).toHaveFocus();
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
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(node).toHaveFocus();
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
});
