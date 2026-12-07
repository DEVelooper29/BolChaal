// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LanguageMenu from '@/components/home/LanguageMenu';
import { FALLBACK_LANGUAGES } from '@/lib/languages';

describe('conversation language menu', () => {
  beforeEach(() => vi.stubGlobal('React', React));
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('starts in auto-detect mode and allows a manual language override', () => {
    const change = vi.fn();
    render(<LanguageMenu value="Auto-detect" onChange={change} />);
    const trigger = screen.getByRole('button', { name: 'Conversation language: Auto-detect' });
    expect(trigger.textContent).toContain('Auto-detect');

    fireEvent.click(trigger);
    expect(screen.getByRole('menuitemradio', { name: /Auto-detect/ }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText('हिन्दी').getAttribute('lang')).toBe('hi-IN');
    expect(screen.getByText('ಕನ್ನಡ').getAttribute('lang')).toBe('kn-IN');
    expect(screen.getByText('ગુજરાતી').getAttribute('lang')).toBe('gu-IN');

    fireEvent.click(screen.getByRole('menuitemradio', { name: /ಕನ್ನಡ/ }));
    expect(change).toHaveBeenCalledWith('Kannada');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('allows selecting Gujarati as the conversation and speech language', () => {
    const change = vi.fn();
    render(<LanguageMenu value="Auto-detect" onChange={change} />);
    fireEvent.click(screen.getByRole('button', { name: 'Conversation language: Auto-detect' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /ગુજરાતી/ }));
    expect(change).toHaveBeenCalledWith('Gujarati');
  });

  it('allows switching back to auto-detect from a manual override', () => {
    const change = vi.fn();
    render(<LanguageMenu value="Hindi" onChange={change} />);
    fireEvent.click(screen.getByRole('button', { name: 'Conversation language: Hindi' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Auto-detect/ }));
    expect(change).toHaveBeenCalledWith('Auto-detect');
  });

  it('shows the four enabled MVP languages even when the backend catalogue has more', () => {
    const catalogue = [
      ...FALLBACK_LANGUAGES,
      {
        value: 'Marathi', code: 'mr', nativeName: 'मराठी', locale: 'mr-IN', script: 'Deva',
        sttCode: 'mr', enabled: false,
        capabilities: {
          speechToText: 'planned', intentUnderstanding: 'planned',
          navigationText: 'planned', textToSpeech: 'unverified',
        } as const,
      },
      {
        value: 'Telugu', code: 'te', nativeName: 'తెలుగు', locale: 'te-IN', script: 'Telu',
        sttCode: 'te', enabled: true,
        capabilities: {
          speechToText: 'available', intentUnderstanding: 'available',
          navigationText: 'available', textToSpeech: 'available',
        } as const,
      },
    ];
    render(<LanguageMenu value="Auto-detect" languages={catalogue} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Conversation language: Auto-detect' }));

    const options = screen.getAllByRole('menuitemradio');
    expect(options).toHaveLength(5);
    expect(screen.getByRole('menuitemradio', { name: /English/ })).toBeTruthy();
    expect(screen.getByRole('menuitemradio', { name: /हिन्दी/ })).toBeTruthy();
    expect(screen.getByRole('menuitemradio', { name: /ಕನ್ನಡ/ })).toBeTruthy();
    expect(screen.getByRole('menuitemradio', { name: /ગુજરાતી/ })).toBeTruthy();
    expect(screen.queryByRole('menuitemradio', { name: /मराठी/ })).toBeNull();
    expect(screen.queryByRole('menuitemradio', { name: /తెలుగు/ })).toBeNull();
    expect(screen.queryByText('Coming soon')).toBeNull();
  });

  it('supports keyboard navigation and Escape', () => {
    render(<LanguageMenu value="Auto-detect" onChange={vi.fn()} />);
    const trigger = screen.getByRole('button', { name: 'Conversation language: Auto-detect' });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    fireEvent.keyDown(screen.getByRole('menuitemradio', { name: /Auto-detect/ }), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('menuitemradio', { name: /English/ }));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
