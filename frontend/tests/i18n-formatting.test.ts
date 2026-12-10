import { describe, expect, it } from 'vitest';
import { formatUiNumber } from '@/lib/i18n';

describe('localized numeric display', () => {
  it('uses Devanagari digits for Hindi', () => {
    expect(formatUiNumber(12345, 'Hindi')).toBe('१२,३४५');
    expect(formatUiNumber(1.5, 'Hindi')).toBe('१.५');
  });

  it('preserves English digits for English', () => {
    expect(formatUiNumber(12345, 'English')).toBe('12,345');
    expect(formatUiNumber(1.5, 'English')).toBe('1.5');
  });
});
