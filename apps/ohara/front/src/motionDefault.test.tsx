import { fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import App from './App';

// The counterpart of reducedMotion.test.tsx: without the preference the
// animations must still run. framer-motion reads the media query once, so this
// lives in its own file (vitest runs each test file in its own module graph).
beforeAll(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }));
});

describe('App without prefers-reduced-motion', () => {
  it('still fades the node modal in', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /^Domain-Driven Design \(/ }));
    expect(screen.getByRole('dialog').style.opacity).toBe('0');
  });

  it('still draws the edges in, starting transparent', () => {
    const { container } = render(<App />);
    const edge = container.querySelector('path.edge');
    expect(edge).not.toBeNull();
    expect(edge!.getAttribute('opacity')).toBe('0');
  });
});
