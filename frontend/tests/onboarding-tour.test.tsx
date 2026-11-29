// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import OnboardingTour from '@/components/home/OnboardingTour';
import { DEMO_DESTINATION_EXAMPLE, SIDDAPURA_DEMO_LOCATION } from '@/lib/navigation/demoLocation';

const defaults={replay:0,phase:'home',routeReady:false,locationReady:false,demoLocation:false,simulation:false,busy:false,onDemoLocation:vi.fn(),onExample:vi.fn()};
describe('first visit guide',()=>{
  beforeEach(()=>{vi.stubGlobal('React',React);localStorage.clear();});
  afterEach(()=>{cleanup();vi.unstubAllGlobals();});
  it('offers demo location, voice and typed examples, then waits for a route',()=>{
    const onDemoLocation=vi.fn(),onExample=vi.fn();
    const props={...defaults,onDemoLocation,onExample};
    const {rerender}=render(<OnboardingTour {...props}/>);
    fireEvent.click(screen.getByRole('button',{name:'Get started'}));
    fireEvent.click(screen.getByRole('button',{name:'Use Siddapura location'}));
    expect(onDemoLocation).toHaveBeenCalledOnce();
    expect(SIDDAPURA_DEMO_LOCATION).toEqual({latitude:12.93315,longitude:77.71495});
    fireEvent.click(screen.getByRole('button',{name:'Next'}));
    expect(screen.getByText('“'+DEMO_DESTINATION_EXAMPLE+'”')).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'Next'}));
    fireEvent.click(screen.getByRole('button',{name:DEMO_DESTINATION_EXAMPLE}));
    expect(onExample).toHaveBeenCalledWith(DEMO_DESTINATION_EXAMPLE);
    fireEvent.click(screen.getByRole('button',{name:'Try a route'}));
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(<OnboardingTour {...props} routeReady/>);
    expect(screen.getByText('Find your way through familiar places.')).toBeTruthy();
  });
  it('remembers skipping and supports replay',()=>{
    const {rerender}=render(<OnboardingTour {...defaults}/>);
    fireEvent.click(screen.getByRole('button',{name:'Skip tour'}));
    expect(localStorage.getItem('bolchaal-onboarding-v1')).toBe('done');
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(<OnboardingTour {...defaults} replay={1}/>);
    expect(screen.getByText('Meet BolChaal.')).toBeTruthy();
  });
});
