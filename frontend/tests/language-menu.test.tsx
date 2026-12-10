// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LanguageMenu from '@/components/home/LanguageMenu';

describe('speech-to-text language indicator', () => {
  beforeEach(() => vi.stubGlobal('React', React));
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('keeps speech-to-text in automatic detection mode for English UI', () => {
    render(<LanguageMenu uiLanguage="English" />);
    expect(screen.getByRole('status', { name: 'Speech input language' }).textContent).toContain('Auto-detect');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText(/ಕನ್ನಡ|Kannada/)).toBeNull();
  });

  it('shows the automatic detection label in Hindi without exposing manual language options', () => {
    render(<LanguageMenu uiLanguage="Hindi" />);
    expect(screen.getByRole('status', { name: 'बोली जाने वाली भाषा' }).textContent).toContain('अपने-आप पहचानें');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText(/ಕನ್ನಡ|Kannada/)).toBeNull();
  });
});
