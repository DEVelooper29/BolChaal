// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LocationModePicker from '@/components/home/LocationModePicker';

describe('starting location mode', () => {
  beforeEach(() => vi.stubGlobal('React', React));
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('switches from live to Siddapura and back through explicit controls', () => {
    const onLive = vi.fn(), onDemo = vi.fn();
    const props = { pending: false, unavailable: false, onLive, onDemo };
    const { rerender } = render(<LocationModePicker {...props} demo={false}/>);
    const live = screen.getByRole('button', { name: 'Live location' });
    const demo = screen.getByRole('button', { name: 'Siddapura test' });
    expect(live.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(demo);
    expect(onDemo).toHaveBeenCalledOnce();
    rerender(<LocationModePicker {...props} demo/>);
    expect(demo.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('status').textContent).toContain('simulated');
    fireEvent.click(live);
    expect(onLive).toHaveBeenCalledOnce();
    rerender(<LocationModePicker {...props} demo={false} unavailable/>);
    expect(screen.getByRole('status').textContent).toContain('GPS unavailable');
  });

  it('locks both options while GPS is being acquired or navigation is busy', () => {
    const onLive = vi.fn(), onDemo = vi.fn();
    const props = { demo: false, unavailable: false, onLive, onDemo };
    const { rerender } = render(<LocationModePicker {...props} pending/>);
    for (const button of screen.getAllByRole('button')) fireEvent.click(button);
    rerender(<LocationModePicker {...props} pending={false} disabled/>);
    for (const button of screen.getAllByRole('button')) fireEvent.click(button);
    expect(onLive).not.toHaveBeenCalled();
    expect(onDemo).not.toHaveBeenCalled();
  });
});
