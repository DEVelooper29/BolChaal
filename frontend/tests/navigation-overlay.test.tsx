// @vitest-environment jsdom
import React from 'react';
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import InstructionBanner from '@/components/navigation/InstructionBanner';

describe('navigation overlay', () => {
  beforeEach(() => vi.stubGlobal('React', React));
  afterEach(() => vi.unstubAllGlobals());

  it('turns the next route landmark into a contextual maneuver cue', () => {
    render(<InstructionBanner
      step={{ type: 'turn', modifier: 'right', instruction: 'Turn right', name: 'Varthur Main Road', distance: 250 }}
      distance={250}
      landmark={{ name: 'City Medical Store' }}
      landmarkDistance={80}
    />);

    expect(screen.getByText('City Medical Store')).toBeTruthy();
    expect(screen.getByText(/Look for/)).toBeTruthy();
  });
});
