// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PrototypeBanner from '@/components/PrototypeBanner';

describe('prototype coverage banner', () => {
  beforeEach(() => vi.stubGlobal('React', React));
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('announces the demo radius and exposes only one copy of the notice to assistive technology', () => {
    render(<PrototypeBanner/>);
    const notice = screen.getByRole('complementary', { name: 'Prototype coverage notice' });
    expect(notice.querySelector('.sr-only')?.textContent).toContain('Prototype notice: Landmark data is currently limited to a 10 km radius around Siddapura, Bengaluru, Karnataka.');
    expect(notice.querySelector('.prototype-banner-track')?.getAttribute('aria-hidden')).toBe('true');
  });
  it('can pause and resume scrolling', () => {
    render(<PrototypeBanner/>);
    const notice = screen.getByRole('complementary', { name: 'Prototype coverage notice' });
    fireEvent.click(screen.getByRole('button', { name: 'Pause scrolling notice' }));
    expect(notice.getAttribute('data-paused')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Resume scrolling notice' }));
    expect(notice.getAttribute('data-paused')).toBe('false');
  });
});
