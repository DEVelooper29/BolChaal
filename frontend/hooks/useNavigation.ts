'use client';

import { useCallback, useEffect, useReducer, useRef } from 'react';
import { GPSLocationProvider } from '@/lib/location/GPSLocationProvider';
import { MockLocationProvider } from '@/lib/location/MockLocationProvider';
import type { LocationProvider } from '@/lib/location/LocationProvider';
import { createInitialNavigationState, navigationReducer } from '@/lib/navigation/RouteTracker';
import type { LocationProviderMode, NavigationEvent } from '@/lib/navigation/types';
import type { RouteResult } from '@/types';

export function useNavigation(options: { route: RouteResult | null; mode?: LocationProviderMode; onEvent?: (event: NavigationEvent) => void }) {
  const [state, dispatch] = useReducer(navigationReducer, undefined, createInitialNavigationState);
  const providerRef = useRef<LocationProvider | null>(null);
  const startedRef = useRef(false);
  const routeRef = useRef(options.route); routeRef.current = options.route;
  const installedRoute = useRef<RouteResult | null>(null);
  const hasRoute = Boolean(options.route);
  const eventRef = useRef(options.onEvent); eventRef.current = options.onEvent;
  const mode = options.mode ?? 'simulation';
  const emitEvent = useCallback((type: NavigationEvent['type'], location?: NavigationEvent['location']) => eventRef.current?.({ type, timestamp: Date.now(), location }), []);

  useEffect(() => {
    const previous = installedRoute.current;
    installedRoute.current = options.route;
    if (previous && options.route && previous.routeId === options.route.routeId && startedRef.current) return;
    if (previous && options.route && previous.routeId !== options.route.routeId && startedRef.current) {
      dispatch({ type: 'REPLACE_ROUTE', route: options.route });
      if (providerRef.current instanceof MockLocationProvider) providerRef.current.replaceRoute(options.route, true);
    } else if (previous !== options.route) {
      dispatch({ type: 'SET_ROUTE', route: options.route });
      if (options.route && providerRef.current instanceof MockLocationProvider) providerRef.current.replaceRoute(options.route);
    }
  }, [options.route]);
  useEffect(() => { dispatch({ type: 'SET_MODE', mode }); }, [mode]);
  useEffect(() => {
    providerRef.current?.stop(); providerRef.current = null; startedRef.current = false;
    const route = routeRef.current;
    if (!route) return;
    const provider = mode === 'simulation' ? new MockLocationProvider(route, { speedMps: route.travelMode === 'walking' ? 5 / 3.6 : route.travelMode === 'cycling' ? 15 / 3.6 : 30 / 3.6 }) : new GPSLocationProvider();
    providerRef.current = provider;
    const unsubscribe = provider.subscribe(location => { dispatch({ type: 'LOCATION', location }); emitEvent('LOCATION_UPDATED', location); const mock = provider instanceof MockLocationProvider ? provider.getState() : null; if (mock?.status === 'arrived') { startedRef.current = false; dispatch({ type: 'ARRIVE' }); emitEvent('DESTINATION_REACHED', location); } });
    const unsubscribeErrors = provider.subscribeToErrors(error => dispatch({ type: 'ERROR', message: error.message }));
    return () => { unsubscribe(); unsubscribeErrors(); provider.stop(); if (providerRef.current === provider) { providerRef.current = null; startedRef.current = false; } };
  }, [emitEvent, mode, hasRoute]);

  const mock = () => providerRef.current instanceof MockLocationProvider ? providerRef.current : null;
  const start = useCallback(() => { const provider = providerRef.current; if (!provider || startedRef.current) return; startedRef.current = true; dispatch({ type: 'START' }); emitEvent('NAVIGATION_STARTED'); provider.start(); }, [emitEvent]);
  const pause = useCallback(() => { mock()?.pause(); dispatch({ type: 'PAUSE' }); emitEvent('NAVIGATION_PAUSED'); }, [emitEvent]);
  const resume = useCallback(() => { mock()?.resume(); dispatch({ type: 'RESUME' }); emitEvent('NAVIGATION_RESUMED'); }, [emitEvent]);
  const arrive = useCallback(() => {
    startedRef.current = false;
    providerRef.current?.stop();
    dispatch({ type: 'ARRIVE' });
  }, []);
  const stop = useCallback((notify = true) => { startedRef.current = false; providerRef.current?.stop(); dispatch({ type: 'STOP' }); if (notify) emitEvent('NAVIGATION_STOPPED'); }, [emitEvent]);
  const reset = useCallback(() => { startedRef.current = false; dispatch({ type: 'SET_ROUTE', route: options.route }); mock()?.reset(); }, [options.route]);
  const setSpeed = useCallback((speedMps: number) => mock()?.setSpeed(speedMps), []);
  const setMultiplier = useCallback((multiplier: number) => { mock()?.setTimeMultiplier(multiplier); dispatch({ type: 'SET_MULTIPLIER', multiplier }); }, []);
  const seek = useCallback((progress: number) => mock()?.seek(progress), []);
  const setNoise = useCallback((meters: number) => mock()?.setNoise(meters), []);
  const startDeviation = useCallback((meters = 30) => mock()?.startDeviation(meters), []);
  const returnToRoute = useCallback(() => mock()?.returnToRoute(), []);
  return { state, controls: { start, pause, resume, stop, arrive, reset, setSpeed, setMultiplier, seek, setNoise, startDeviation, returnToRoute } };
}
