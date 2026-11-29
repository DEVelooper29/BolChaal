// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NAVIGATION_TRANSITION_MS, useNavigationTransition } from '@/hooks/useNavigationTransition';

describe('shared navigation transition', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('matchMedia', () => ({ matches: false })); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  it('holds entering for 900ms, rejects duplicate starts, then reverses before clearing mode', () => {
    const { result } = renderHook(() => useNavigationTransition());
    act(() => { expect(result.current.enter('simulation')).toBe(true); expect(result.current.enter('gps')).toBe(false); });
    expect(result.current).toMatchObject({ phase: 'entering', mode: 'simulation' });
    act(() => vi.advanceTimersByTime(NAVIGATION_TRANSITION_MS - 1));
    expect(result.current.phase).toBe('entering');
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.phase).toBe('navigating');
    act(() => { expect(result.current.exit()).toBe(true); expect(result.current.exit()).toBe(false); });
    expect(result.current).toMatchObject({ phase: 'exiting', mode: 'simulation' });
    act(() => vi.advanceTimersByTime(NAVIGATION_TRANSITION_MS));
    expect(result.current).toMatchObject({ phase: 'home', mode: null });
  });
  it('cancels an interrupted entry and cleans up timers on unmount', () => {
    const { result, unmount } = renderHook(() => useNavigationTransition());
    act(() => { result.current.enter('gps'); });
    act(() => vi.advanceTimersByTime(300));
    act(() => { result.current.exit(); });
    act(() => vi.advanceTimersByTime(600));
    expect(result.current.phase).toBe('exiting');
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('skips the delay for reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { result } = renderHook(() => useNavigationTransition());
    act(() => { result.current.enter('gps'); });
    act(() => vi.advanceTimersByTime(0));
    expect(result.current.phase).toBe('navigating');
    act(() => { result.current.exit(); });
    act(() => vi.advanceTimersByTime(0));
    expect(result.current.phase).toBe('home');
  });
});
