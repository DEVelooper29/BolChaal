// @vitest-environment jsdom
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MobileLandmarkCard from '@/components/navigation/MobileLandmarkCard';

describe('mobile landmark card', () => {
  beforeEach(() => vi.stubGlobal('React', React));
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('shows the next landmark and its distance', () => {
    render(<MobileLandmarkCard landmark={{ id: 'medical', name: 'Ram Medical Store', aliases: [], category: 'pharmacy', latitude: 12.93, longitude: 77.71, source: 'openstreetmap', distanceFromRoute: 5, distanceAlongRoute: 220, routeProgress: 0.2, side: 'left' }} distance={220}/>);
    expect(screen.getByText('Ram Medical Store')).toBeTruthy();
    expect(screen.getByText('220 m ahead')).toBeTruthy();
  });
  it('does not occupy space when no landmark is available', () => {
    const { container } = render(<MobileLandmarkCard landmark={null} distance={0}/>);
    expect(container.firstChild).toBeNull();
  });
});
