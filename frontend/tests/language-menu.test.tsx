// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LanguageMenu from '@/components/home/LanguageMenu';

describe('speech input and saved response preference', () => {
  beforeEach(() => vi.stubGlobal('React', React));
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('defaults to automatic speech detection independently of English replies', () => {
    const onOpen = vi.fn(), onInputLanguageChange = vi.fn();
    render(<LanguageMenu uiLanguage="English" onOpen={onOpen} onInputLanguageChange={onInputLanguageChange}/>);
    const input = screen.getByRole('combobox', {name:'Speech input language'}) as HTMLSelectElement;
    expect(input.value).toBe('auto');
    fireEvent.change(input, {target:{value:'hi'}});
    expect(onInputLanguageChange).toHaveBeenCalledWith('hi');
    fireEvent.change(input,{target:{value:'kn'}});
    expect(onInputLanguageChange).toHaveBeenCalledWith('kn');
    fireEvent.click(screen.getByRole('button',{name:'Change language'}));
    expect(onOpen).toHaveBeenCalledOnce();
    expect(screen.getByText('Assistant language: English')).toBeTruthy();
  });

  it('shows detected input independently of Hindi response language', () => {
    render(<LanguageMenu uiLanguage="Hindi" detectedLanguage="english"/>);
    expect((screen.getByRole('combobox',{name:'बोली जाने वाली भाषा'}) as HTMLSelectElement).value).toBe('auto');
    expect(screen.getByRole('status').textContent).toContain('English');
    expect(screen.getByRole('button',{name:'भाषा बदलें'})).toBeTruthy();
    expect(screen.getByText('सहायक की भाषा: हिन्दी')).toBeTruthy();
    expect(screen.getByRole('option',{name:'ಕನ್ನಡ'})).toBeTruthy();
  });
});
