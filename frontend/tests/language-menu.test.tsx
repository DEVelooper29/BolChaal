// @vitest-environment jsdom
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LanguageMenu from '@/components/home/LanguageMenu';

describe('speech input and saved response preference', () => {
  beforeEach(() => vi.stubGlobal('React', React));
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('defaults to auto-detect and selects Hindi and Kannada independently of English replies', () => {
    const onOpen = vi.fn(), onInputLanguageChange = vi.fn();
    function Harness(){
      const [value,setValue]=useState<'auto'|'en'|'hi'|'kn'>('auto');
      return <LanguageMenu uiLanguage="English" inputLanguage={value} onOpen={onOpen} onInputLanguageChange={next=>{setValue(next);onInputLanguageChange(next);}}/>;
    }
    render(<Harness/>);
    fireEvent.click(screen.getByRole('button',{name:'Speech input language: Auto-detect'}));
    expect(screen.getByRole('menuitemradio',{name:/Auto-detect/}).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('menuitemradio',{name:'हिन्दी'}));
    expect(onInputLanguageChange).toHaveBeenCalledWith('hi');
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Speech input language: हिन्दी'}));
    fireEvent.click(screen.getByRole('menuitemradio',{name:'ಕನ್ನಡ'}));
    expect(onInputLanguageChange).toHaveBeenCalledWith('kn');
    fireEvent.click(screen.getByRole('button',{name:'Change language'}));
    expect(onOpen).toHaveBeenCalledOnce();
    expect(screen.getByText('Assistant language: English')).toBeTruthy();
  });

  it('supports keyboard navigation, Escape and outside dismissal', () => {
    render(<LanguageMenu uiLanguage="English"/>);
    const trigger=screen.getByRole('button',{name:'Speech input language: Auto-detect'});
    fireEvent.keyDown(trigger,{key:'ArrowDown'});
    expect(document.activeElement).toBe(screen.getByRole('menuitemradio',{name:/Auto-detect/}));
    fireEvent.keyDown(document.activeElement!,{key:'End'});
    expect(document.activeElement).toBe(screen.getByRole('menuitemradio',{name:'ಕನ್ನಡ'}));
    fireEvent.keyDown(document.activeElement!,{key:'Escape'});
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    fireEvent.click(trigger);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('shows detected input independently of Hindi response language', () => {
    render(<LanguageMenu uiLanguage="Hindi" detectedLanguage="english"/>);
    expect(screen.getByRole('status').textContent).toContain('English');
    expect(screen.getByRole('button',{name:'भाषा बदलें'})).toBeTruthy();
    expect(screen.getByText('सहायक की भाषा: हिन्दी')).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:/बोली जाने वाली भाषा:/}));
    expect(screen.getByRole('menuitemradio',{name:'ಕನ್ನಡ'})).toBeTruthy();
  });
});
