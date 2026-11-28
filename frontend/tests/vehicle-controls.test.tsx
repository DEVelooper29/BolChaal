// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import VehicleTuningControls from '@/components/map/VehicleTuningControls';
import { DEFAULT_VEHICLE_TUNING } from '@/lib/map/vehicleTransform';
import { DEFAULT_CHASE_TUNING } from '@/lib/map/navigationPresentation';

const diagnostics = { fps: 59.8, heading: 359.4, position: { latitude: 12.93, longitude: 77.71 }, distance: 42, cameraState: 'following' as const };

describe('VehicleTuningControls', () => {
  beforeEach(() => vi.stubGlobal('React', React));
  afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it('updates model scale and yaw without touching navigation state', () => {
    const change = vi.fn();
    render(<VehicleTuningControls tuning={DEFAULT_VEHICLE_TUNING} chaseTuning={DEFAULT_CHASE_TUNING} status="ready" diagnostics={diagnostics} onTuningChange={change} onChaseTuningChange={() => {}} />);

    fireEvent.change(screen.getByLabelText('Vehicle scale'), { target: { value: '1.4' } });
    fireEvent.change(screen.getByLabelText('Vehicle rotation'), { target: { value: '120' } });

    expect(change).toHaveBeenNthCalledWith(1, { ...DEFAULT_VEHICLE_TUNING, modelScale: 1.4 });
    expect(change).toHaveBeenNthCalledWith(2, { ...DEFAULT_VEHICLE_TUNING, yawDegrees: 120 });
    expect(screen.getByText('ready')).toBeTruthy();
  });

  it('updates chase-camera values and resets defaults', () => {
    const change = vi.fn();
    render(<VehicleTuningControls tuning={DEFAULT_VEHICLE_TUNING} chaseTuning={DEFAULT_CHASE_TUNING} status="loading" diagnostics={diagnostics} onTuningChange={() => {}} onChaseTuningChange={change} />);

    fireEvent.change(screen.getByLabelText('Camera pitch'), { target: { value: '60' } });
    fireEvent.change(screen.getByLabelText('Map zoom'), { target: { value: '17.5' } });
    fireEvent.change(screen.getByLabelText('Screen position'), { target: { value: '0.8' } });
    fireEvent.change(screen.getByLabelText('Camera lookahead'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reset camera tuning' }));

    expect(change).toHaveBeenNthCalledWith(1, { ...DEFAULT_CHASE_TUNING, pitch: 60 });
    expect(change).toHaveBeenNthCalledWith(2, { ...DEFAULT_CHASE_TUNING, zoom: 17.5 });
    expect(change).toHaveBeenNthCalledWith(3, { ...DEFAULT_CHASE_TUNING, screenY: 0.8 });
    expect(change).toHaveBeenNthCalledWith(4, { ...DEFAULT_CHASE_TUNING, cameraLookaheadMeters: 50 });
    expect(change).toHaveBeenLastCalledWith(DEFAULT_CHASE_TUNING);
    expect(screen.getByText(/FPS 59.8/)).toBeTruthy();
    expect(screen.getByText(/Camera following/)).toBeTruthy();
  });

  it('does not render in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    render(<VehicleTuningControls tuning={DEFAULT_VEHICLE_TUNING} chaseTuning={DEFAULT_CHASE_TUNING} status="ready" diagnostics={null} onTuningChange={() => {}} onChaseTuningChange={() => {}} />);
    expect(screen.queryByText('3D tune')).toBeNull();
  });
});
