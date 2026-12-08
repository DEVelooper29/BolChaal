// @vitest-environment jsdom
import React, { StrictMode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import OnboardingTour from '@/components/home/OnboardingTour';
import { DEMO_DESTINATION_EXAMPLE, SIDDAPURA_DEMO_LOCATION } from '@/lib/navigation/demoLocation';

const defaults={replay:0,phase:'home',routeReady:false,locationReady:false,demoLocation:false,simulation:false,busy:false,onDemoLocation:vi.fn(),onExample:vi.fn()};
const click=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
function reachTyping(){click('Get started');click('Next');click('Next');}
describe('first visit guide',()=>{
  beforeEach(()=>{vi.stubGlobal('React',React);localStorage.clear();});
  afterEach(()=>{cleanup();vi.unstubAllGlobals();});
  it('offers demo location, voice and typed examples, then finishes without reopening on a route',()=>{
    const onDemoLocation=vi.fn(),onExample=vi.fn();
    const props={...defaults,onDemoLocation,onExample};
    const {rerender}=render(<OnboardingTour {...props}/>);
    click('Get started');click('Use Siddapura location');
    expect(onDemoLocation).toHaveBeenCalledOnce();
    expect(SIDDAPURA_DEMO_LOCATION).toEqual({latitude:12.954469183140535,longitude:77.73316211946458});
    click('Next');
    expect(screen.getByText('“'+DEMO_DESTINATION_EXAMPLE+'”')).toBeTruthy();
    click('Next');click(DEMO_DESTINATION_EXAMPLE);
    expect(onExample).toHaveBeenCalledWith(DEMO_DESTINATION_EXAMPLE);
    click('Done');
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(<OnboardingTour {...props} busy/>);
    rerender(<OnboardingTour {...props} routeReady/>);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('includes an interactive developer step when enabled',()=>{
    const onOpenDeveloper=vi.fn();
    const props={...defaults,developerEnabled:true,onOpenDeveloper};
    const {rerender}=render(<OnboardingTour {...props}/>);
    reachTyping();click('Next');
    expect(screen.getByText('Explore the developer tools.')).toBeTruthy();
    expect(screen.getByText('Simulation')).toBeTruthy();
    expect(screen.getByText('Camera')).toBeTruthy();
    expect(screen.getByText('Diagnostics')).toBeTruthy();
    click('Open Dev tools');
    expect(onOpenDeveloper).toHaveBeenCalledOnce();
    rerender(<OnboardingTour {...props} developerOpen/>);
    click('Done');
    rerender(<OnboardingTour {...props} routeReady/>);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('shows route tips when an explicitly replayed guide has a route',()=>{
    localStorage.setItem('bolchaal-onboarding-v1','done');
    const {rerender}=render(<OnboardingTour {...defaults} routeReady/>);
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(<OnboardingTour {...defaults} routeReady replay={1}/>);
    reachTyping();click('Next');
    expect(screen.getByText('Find your way through familiar places.')).toBeTruthy();
    click('Next');click('Done');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it.each(['waiting','active','done'])('does not reopen a legacy %s tour on load or route updates',saved=>{
    localStorage.setItem('bolchaal-onboarding-v1',saved);
    const {rerender}=render(<OnboardingTour {...defaults}/>);
    rerender(<OnboardingTour {...defaults} routeReady/>);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(localStorage.getItem('bolchaal-onboarding-v1')).toBe('done');
  });
  it('handles StrictMode and remembers the first visit even before completion',()=>{
    const {unmount}=render(<StrictMode><OnboardingTour {...defaults}/></StrictMode>);
    expect(screen.getByText('Meet BolChaal.')).toBeTruthy();
    unmount();
    render(<OnboardingTour {...defaults}/>);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('waits for landmark setup to finish before showing the first-visit guide',()=>{
    const {rerender}=render(<OnboardingTour {...defaults} suspended/>);
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(<OnboardingTour {...defaults} suspended={false}/>);
    expect(screen.getByText('Meet BolChaal.')).toBeTruthy();
  });
  it('remembers skipping and supports replay',()=>{
    const {rerender}=render(<OnboardingTour {...defaults}/>);
    click('Skip tour');
    expect(localStorage.getItem('bolchaal-onboarding-v1')).toBe('done');
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(<OnboardingTour {...defaults} replay={1}/>);
    expect(screen.getByText('Meet BolChaal.')).toBeTruthy();
  });
});
