// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LanguageSetup from '@/components/home/LanguageSetup';

describe('first-login language setup', () => {
  beforeEach(() => vi.stubGlobal('React', React));
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('offers exactly English and Hindi, requires a selection, then saves it', async () => {
    const onSelect = vi.fn().mockResolvedValue(undefined);
    render(<LanguageSetup open onSelect={onSelect} />);

    const dialog = await screen.findByRole('dialog', { name: 'Choose your language' });
    expect(screen.getAllByRole('button')).toHaveLength(4);
    expect(screen.getByRole('button', {name:'Speak to choose your language'})).toBeTruthy();
    expect(screen.getByRole('button', { name: 'English' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'हिन्दी' })).toBeTruthy();
    expect(screen.queryByText(/ಕನ್ನಡ|Kannada/)).toBeNull();

    const continueButton = screen.getByRole('button', { name: 'Continue' });
    expect((continueButton as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'हिन्दी' }));
    expect(screen.getByRole('button', { name: 'हिन्दी' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'आगे बढ़ें' }));

    await waitFor(() => expect(onSelect).toHaveBeenCalledWith('Hindi'));
    expect(dialog.isConnected).toBe(true);
  });

  it('does not dismiss the required selection step with Escape', async () => {
    const onSelect = vi.fn().mockResolvedValue(undefined);
    render(<LanguageSetup open onSelect={onSelect} />);
    const dialog = await screen.findByRole('dialog');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(onSelect).not.toHaveBeenCalled();
  });
  it('lets an existing user cancel or confirm a changed preference', async () => {
    const onSelect = vi.fn().mockResolvedValue(undefined), onClose = vi.fn();
    render(<LanguageSetup open initialLanguage="English" onSelect={onSelect} onClose={onClose}/>);
    const dialog = await screen.findByRole('dialog');
    expect(screen.getByRole('button',{name:'English'}).getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(dialog,{key:'Escape'});
    expect(onClose).toHaveBeenCalledOnce();
    expect(onSelect).not.toHaveBeenCalled();
  });
  it('can change the initial saved Hindi preference back to English', async () => {
    const onSelect = vi.fn().mockResolvedValue(undefined);
    render(<LanguageSetup open initialLanguage="Hindi" onSelect={onSelect} onClose={vi.fn()}/>);
    await screen.findByRole('dialog');
    expect(screen.getByRole('button',{name:'हिन्दी'}).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button',{name:'English'}));
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Continue'}));
    await waitFor(()=>expect(onSelect).toHaveBeenCalledWith('English'));
  });
});
