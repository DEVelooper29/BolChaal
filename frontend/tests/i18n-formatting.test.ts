import { describe, expect, it } from 'vitest';
import { formatLocalizedDistance, formatLocalizedNumber } from '@/lib/i18n';

describe('localized number formatting', () => {
  it('formats numbers with Hindi locale digits', () => {
    expect(formatLocalizedNumber(12345, 'Hindi')).toBe('१२,३४५');
    expect(formatLocalizedNumber(12, 'Hindi', 1)).toBe('१२.०');
  });

  it('formats distances with Hindi digits and Hindi units', () => {
    expect(formatLocalizedDistance(280, 'Hindi')).toBe('२८० मीटर');
    expect(formatLocalizedDistance(1500, 'Hindi')).toBe('१.५ किमी');
  });

  it('keeps English formatting unchanged', () => {
    expect(formatLocalizedNumber(12345, 'English')).toBe('12,345');
    expect(formatLocalizedDistance(280, 'English')).toBe('280 m');
    expect(formatLocalizedDistance(1500, 'English')).toBe('1.5 km');
  });
});
