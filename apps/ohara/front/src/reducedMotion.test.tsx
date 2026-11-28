import { render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import App from './App';

// framer-motion reads (prefers-reduced-motion) once, when the first motion
// element mounts, so the preference is set before any render in this file
// (vitest runs each test file in its own module graph).
beforeAll(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(prefers-reduced-motion)',
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }));
});

const nextFrames = () => new Promise((resolve) => setTimeout(resolve, 50));

describe('App with prefers-reduced-motion', () => {
  it('shows trail nodes at their final size instead of springing in', async () => {
    render(<App />);
    const node = screen.getByRole('button', { name: /^Domain-Driven Design \(/ });
    await nextFrames();
    // A spring from scale 0.8 is still moving after 50 ms; with reduced
    // motion framer-motion jumps transforms straight to the target.
    expect(node.style.transform).toBe('none');
  });
});
