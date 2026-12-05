import '@testing-library/jest-dom';
import { afterEach } from 'vitest';

// The app keeps its screen in the URL hash and history.state, and jsdom keeps
// both across the tests of a file. After each test (and after Testing
// Library's cleanup), let any queued history traversal land, then start the
// next test from a clean address.
afterEach(async () => {
  for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  window.history.replaceState(null, '', '/');
});
