// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import InstructionBanner from '@/components/navigation/InstructionBanner';

describe('navigation overlay', () => {
  beforeEach(() => vi.stubGlobal('React', React));
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('turns the next route landmark into a contextual maneuver cue', () => {
    render(<InstructionBanner
      step={{ index: 0, type: 'turn', modifier: 'right', instruction: 'Turn right', name: 'Varthur Main Road', distance: 250, duration: 30, maneuverLocation: { latitude: 12.93, longitude: 77.71 }, distanceAlongRoute: 250, durationAlongRoute: 30 }}
      distance={250}
      landmark={{ id: 'test-landmark', osmId: '123', osmType: 'node', name: 'City Medical Store', aliases: [], category: 'pharmacy', latitude: 12.93, longitude: 77.71, source: 'openstreetmap', distanceFromRoute: 5, distanceAlongRoute: 80, routeProgress: 0.2, side: 'left' }}
      landmarkDistance={80}
    />);

    expect(screen.getByText('City Medical Store')).toBeTruthy();
    expect(screen.getByText(/Look for/)).toBeTruthy();
  });
  it('shows a persistent arrival confirmation instead of a zero-distance turn', () => {
    render(<InstructionBanner arrived destinationName="Ambur Dum Biryani" step={null} distance={0}><button>Done</button></InstructionBanner>);
    expect(screen.getByText('Destination reached')).toBeTruthy();
    expect(screen.getByText('Ambur Dum Biryani')).toBeTruthy();
    expect(screen.queryByText('0 m')).toBeNull();
    expect(screen.queryByText('Continue on the route')).toBeNull();
    expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy();
  });
});
