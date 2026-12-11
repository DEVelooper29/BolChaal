// @vitest-environment jsdom
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeveloperConsoleDock, PanePreviewControls } from '@/components/home/DeveloperConsole';

function Harness() {
  const [open, setOpen] = useState(false);
  return <><button onClick={() => setOpen(true)}>Open tools</button><DeveloperConsoleDock open={open} onOpenChange={setOpen} diagnostics={<p>GPS info</p>}><input aria-label="Simulation setting" defaultValue="original"/></DeveloperConsoleDock></>;
}

describe('floating developer tools', () => {
  beforeEach(() => vi.stubGlobal('React', React));
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('starts closed and preserves simulation controls when switching tabs', () => {
    render(<Harness/>);
    expect(screen.queryByRole('complementary', { name: 'Developer tools' })).toBeNull();
    fireEvent.click(screen.getByText('Open tools'));
    const panel = screen.getByRole('complementary', { name: 'Developer tools' });
    const input = screen.getByLabelText('Simulation setting') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'edited' } });
    fireEvent.click(screen.getByRole('button', { name: 'Camera' }));
    expect(panel.getAttribute('data-tab')).toBe('camera');
    fireEvent.click(screen.getByRole('button', { name: 'Diagnostics' }));
    expect(panel.getAttribute('data-tab')).toBe('diagnostics');
    fireEvent.click(screen.getByRole('button', { name: 'Simulation' }));
    expect((screen.getByLabelText('Simulation setting') as HTMLInputElement).value).toBe('edited');
  });
  it('opens each pane preview using its own button', () => {
    const onPreviewPane = vi.fn();
    render(<PanePreviewControls onPreviewPane={onPreviewPane}/>);
    fireEvent.click(screen.getByRole('button',{name:'Language selection'}));
    fireEvent.click(screen.getByRole('button',{name:'Initial landmark setup'}));
    fireEvent.click(screen.getByRole('button',{name:'Journey feedback'}));
    expect(onPreviewPane.mock.calls).toEqual([['language'],['landmarks'],['feedback']]);
  });
  it('disables previews while a real interaction is active', () => {
    const onPreviewPane = vi.fn();
    render(<PanePreviewControls onPreviewPane={onPreviewPane} disabled/>);
    expect(screen.getAllByRole('button').every(button=>(button as HTMLButtonElement).disabled)).toBe(true);
  });
  it('minimizes, restores and fully closes the panel', () => {
    render(<Harness/>);
    fireEvent.click(screen.getByText('Open tools'));
    fireEvent.click(screen.getByRole('button', { name: 'Minimize developer panel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Restore developer panel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close developer panel' }));
    expect(screen.queryByRole('button', { name: 'Restore developer panel' })).toBeNull();
    expect(screen.queryByRole('complementary', { name: 'Developer tools' })).toBeNull();
  });
});
