// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LanguageMenu from '@/components/home/LanguageMenu';
import { FALLBACK_LANGUAGES } from '@/lib/languages';

describe('conversation language menu', () => {
  beforeEach(() => vi.stubGlobal('React', React));
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('shows available languages in native scripts and returns backend values', () => {
    const change = vi.fn();
    render(<LanguageMenu value="English" onChange={change}/>);
    fireEvent.click(screen.getByRole('button', {name:'Conversation language: English'}));
    expect(screen.getByRole('menuitemradio', {name:'English'}).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText('हिन्दी').getAttribute('lang')).toBe('hi-IN');
    expect(screen.getByText('ಕನ್ನಡ').getAttribute('lang')).toBe('kn-IN');
    fireEvent.click(screen.getByRole('menuitemradio', {name:/ಕನ್ನಡ/}));
    expect(change).toHaveBeenCalledWith('Kannada');
    expect(screen.queryByRole('menu')).toBeNull();
  });
  it('does not offer planned languages as selectable until capabilities are enabled', () => {
    const catalogue = [
      ...FALLBACK_LANGUAGES,
      { value: 'Marathi', code: 'mr', nativeName: 'मराठी', locale: 'mr-IN', script: 'Deva', sttCode: null, enabled: false,
        capabilities: { speechToText: 'planned', intentUnderstanding: 'planned', navigationText: 'planned', textToSpeech: 'unverified' } as const },
    ];
    render(<LanguageMenu value="English" languages={catalogue} onChange={vi.fn()}/>);
    fireEvent.click(screen.getByRole('button', {name:'Conversation language: English'}));
    expect(screen.queryByRole('menuitemradio', {name:/मराठी/})).toBeNull();
    expect(screen.getByText(/more Indian languages are in the rollout list/i)).toBeTruthy();
  });
  it('supports keyboard navigation and Escape', () => {
    render(<LanguageMenu value="English" onChange={vi.fn()}/>);
    const trigger = screen.getByRole('button', {name:'Conversation language: English'});
    fireEvent.keyDown(trigger, {key:'ArrowDown'});
    fireEvent.keyDown(screen.getByRole('menuitemradio', {name:'English'}), {key:'ArrowDown'});
    expect(document.activeElement).toBe(screen.getByRole('menuitemradio', {name:/हिन्दी/}));
    fireEvent.keyDown(document.activeElement!, {key:'Escape'});
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
