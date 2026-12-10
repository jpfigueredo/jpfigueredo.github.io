import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import i18n from '../i18n/config';
import { LanguageSelector } from './LanguageSelector';

afterEach(async () => {
  cleanup();
  await act(() => i18n.changeLanguage('en'));
});

describe('LanguageSelector', () => {
  it('saves the language chosen with each button', async () => {
    render(<LanguageSelector />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Switch to Portuguese' }));
    });
    expect(i18n.language).toBe('pt');
    expect(localStorage.getItem('i18nextLng')).toBe('pt');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Switch to English' }));
    });
    expect(i18n.language).toBe('en');
    expect(localStorage.getItem('i18nextLng')).toBe('en');
  });
});
