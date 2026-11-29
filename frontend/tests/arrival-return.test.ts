// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ARRIVAL_MIN_VISIBLE_MS, ARRIVAL_MAX_VISIBLE_MS, useArrivalReturn } from '@/hooks/useArrivalReturn';

describe('automatic return after arrival', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('shows the confirmation for at least three seconds and returns only once', () => {
    const onReturn = vi.fn();
    const { unmount } = renderHook(() => useArrivalReturn({ active: true, isSpeaking: () => false, onReturn }));
    act(() => vi.advanceTimersByTime(ARRIVAL_MIN_VISIBLE_MS - 1));
    expect(onReturn).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onReturn).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(ARRIVAL_MAX_VISIBLE_MS));
    expect(onReturn).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('waits for speech, then returns', () => {
    let speaking = true;
    const onReturn = vi.fn();
    const { unmount } = renderHook(() => useArrivalReturn({ active: true, isSpeaking: () => speaking, onReturn }));
    act(() => vi.advanceTimersByTime(5000));
    expect(onReturn).not.toHaveBeenCalled();
    speaking = false;
    act(() => vi.advanceTimersByTime(250));
    expect(onReturn).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('returns even if the speech provider stalls', () => {
    const onReturn = vi.fn();
    const { unmount } = renderHook(() => useArrivalReturn({ active: true, isSpeaking: () => true, onReturn }));
    act(() => vi.advanceTimersByTime(ARRIVAL_MAX_VISIBLE_MS));
    expect(onReturn).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('cancels automatic return when the user manually exits', () => {
    const onReturn = vi.fn();
    const { rerender, unmount } = renderHook(({ active }) => useArrivalReturn({ active, isSpeaking: () => false, onReturn }), { initialProps: { active: true } });
    act(() => vi.advanceTimersByTime(1000));
    rerender({ active: false });
    act(() => vi.advanceTimersByTime(ARRIVAL_MAX_VISIBLE_MS));
    expect(onReturn).not.toHaveBeenCalled();
    unmount();
  });
});
