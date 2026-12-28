'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import type { Coordinates, RouteLandmark, RouteResult } from '@/types';
import type { LocationUpdate } from '@/lib/location/LocationProvider';
import type { NavigationStatus } from '@/lib/navigation/types';
import { splitRouteAtDistance } from '@/lib/navigation/geo';
import { landmarkProgressSegments, selectLandmarksForMap } from '@/lib/navigation/landmarks';
import { accuracyCircle, toLngLat } from '@/lib/map/geojson';
import MapRouteLayers from './map/MapRouteLayers';
import { EndpointMarkers, LandmarkMarkers, UserLocationMarker } from './map/MapMarkers';
import VehicleLayer, { type VehiclePresentationHandle } from './map/VehicleLayer';
import { DEFAULT_VEHICLE_TUNING } from '@/lib/map/vehicleTransform';
import type { VehicleLayerStatus, NavigationAvatar } from './map/VehicleCustomLayer';
import MapBuildings from './map/MapBuildings';
import NavigationEffects from './map/NavigationEffects';
import RouteSearchOverlay, { type RouteSearchMode } from './map/RouteSearchOverlay';
import VehicleTuningControls from './map/VehicleTuningControls';
import { useUiLanguage } from '@/providers/AuthProvider';
import { uiMessage, uiText } from '@/lib/i18n';
import type { VehicleTuning } from '@/lib/map/vehicleTransform';
import { NAVIGATION_TRANSITION_MS, type NavigationPhase } from '@/hooks/useNavigationTransition';
import { chaseCameraTarget, DEFAULT_CHASE_TUNING, PEDESTRIAN_CHASE_PITCH, NavigationPresentationController, type ChaseCameraState, type ChaseTuning, type PresentationDiagnostics } from '@/lib/map/navigationPresentation';

const OPENFREEMAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const EMPTY_LANDMARKS: RouteLandmark[] = [];
const DEFAULT_CENTER: [number, number] = [77.6101, 12.9352];
const DEFAULT_MAP_COORDINATE: Coordinates = { longitude: DEFAULT_CENTER[0], latitude: DEFAULT_CENTER[1] };

type MapViewProps = { locationFocus?: Coordinates | null; revealRouteId?: string; routeSearch?: RouteSearchMode | null; routeSearchOrigin?: Coordinates | null; start: Coordinates | null; destination: Coordinates | null; geometry: Coordinates[]; cumulativeDistances?: number[]; travelledDistance?: number; currentLocation?: LocationUpdate | null; landmarks?: RouteLandmark[]; landmarkDiagnostics?: RouteResult['landmarkDiagnostics']; onMapClick?: (point: Coordinates) => void; navigating?: boolean; navigationStatus?: NavigationStatus; simulationMultiplier?: number; developerDock?: HTMLElement | null; nextLandmarkId?: string; phase?: NavigationPhase; onReadyChange?: (ready: boolean) => void; getNavigationHeight?: () => number; getOverviewLeftInset?: () => number; avatar?: NavigationAvatar };

export default function MapView({ locationFocus, revealRouteId, routeSearch = null, routeSearchOrigin, start, destination, geometry, cumulativeDistances = [], travelledDistance = 0, currentLocation, landmarks = [], landmarkDiagnostics, onMapClick, navigating = false, navigationStatus, simulationMultiplier = 1, developerDock, nextLandmarkId, phase, onReadyChange, getNavigationHeight, getOverviewLeftInset, avatar = 'car' }: MapViewProps) {
  const uiLanguage = useUiLanguage();
  const text = (value: string) => uiText(uiLanguage ?? 'English', value);
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const appliedLocationFocus = useRef<Coordinates | null>(null);
  const clickHandler = useRef(onMapClick);
  const cameraPhase = useRef<NavigationPhase | undefined>(undefined);
  const originalMaxPitch = useRef<number | null>(null);
  const overview = useRef<{ center: ReturnType<MapLibreMap['getCenter']>; zoom: number; pitch: number; bearing: number; padding: ReturnType<MapLibreMap['getPadding']>; geometry: Coordinates[] } | null>(null);
  const chaseActive = phase ? phase === 'navigating' : navigating;
  const canFitOverview = phase ? phase === 'home' : navigationStatus !== 'navigating' && navigationStatus !== 'paused';
  const vehicleHandle = useRef<VehiclePresentationHandle | null>(null);
  const presentation = useRef<NavigationPresentationController | null>(null);
  const vehicleTuningRef = useRef<VehicleTuning>(DEFAULT_VEHICLE_TUNING);
  const gaitState = useRef({ status: navigationStatus, speed: currentLocation?.speed ?? 0, multiplier: simulationMultiplier });
  gaitState.current = { status: navigationStatus, speed: currentLocation?.speed ?? 0, multiplier: simulationMultiplier };
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [ready, setReady] = useState(false);
  const [drawnRouteId, setDrawnRouteId] = useState<string | null>(null);
  const [cameraState, setCameraState] = useState<ChaseCameraState>('preview');
  const [error, setError] = useState('');
  const [vehicleStatus, setVehicleStatus] = useState<VehicleLayerStatus>('loading');
  const [vehicleTuning, setVehicleTuning] = useState<VehicleTuning>(DEFAULT_VEHICLE_TUNING);
  const [chaseTuning, setChaseTuning] = useState<ChaseTuning>(DEFAULT_CHASE_TUNING);
  const [diagnostics, setDiagnostics] = useState<PresentationDiagnostics | null>(null);
  clickHandler.current = onMapClick;
  vehicleTuningRef.current = vehicleTuning;
  // Include the actual endpoint pins as well as every vertex of the route.
  const points = useMemo(() => [...(start ? [start] : []), ...geometry, ...(destination ? [destination] : [])], [destination, geometry, start]);
  const routeLength = cumulativeDistances.at(-1) ?? 0;
  const fitOverview = useCallback((duration: number) => {
    if (!map || !ready || !canFitOverview || !points.length) return;
    const { clientWidth: width, clientHeight: height } = map.getContainer();
    if (!width || !height) return;
    const horizontalPadding = Math.min(72, Math.floor(width * .20));
    const leftInset = Math.max(0, getOverviewLeftInset?.() ?? 0);
    const padding = {
      top: Math.min(76, Math.floor(height * .22)),
      bottom: Math.min(60, Math.floor(height * .18)),
      left: Math.min(width - horizontalPadding - 1, horizontalPadding + leftInset, width * .70),
      right: horizontalPadding,
    };
    // fitBounds uses a flat projected rectangle. Reset chase-camera tilt,
    // bearing and persistent padding before fitting to avoid clipping pins.
    map.jumpTo({ pitch: 0, bearing: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 } });
    if (points.length === 1) {
      map.easeTo({ center: toLngLat(points[0]), zoom: 15, duration, offset: [(padding.left - padding.right) / 2, 0] });
      return;
    }
    const bounds = points.reduce((value, point) => value.extend(toLngLat(point)), new maplibregl.LngLatBounds(toLngLat(points[0]), toLngLat(points[0])));
    const maxZoom = routeLength > 0 && routeLength <= 50 ? 19 : 17;
    map.fitBounds(bounds, { padding, maxZoom, pitch: 0, bearing: 0, duration, linear: true });
  }, [map, ready, canFitOverview, points, getOverviewLeftInset, routeLength]);
  const fitOverviewRef = useRef(fitOverview);
  fitOverviewRef.current = fitOverview;
  const sections = useMemo(() => geometry.length && cumulativeDistances.length === geometry.length ? splitRouteAtDistance(geometry, cumulativeDistances, travelledDistance) : { travelled: [] as Coordinates[], remaining: geometry }, [cumulativeDistances, geometry, travelledDistance]);
  const landmarkNavigationActive = navigating && (!navigationStatus || ['navigating', 'paused', 'arrived'].includes(navigationStatus));
  // Even if enrichment arrives immediately, let the route finish drawing
  // before starting the landmark stagger. Live navigation is never delayed.
  const mapLandmarks = revealRouteId && drawnRouteId !== revealRouteId && !navigating ? EMPTY_LANDMARKS : landmarks;
  const visibleLandmarks = useMemo(() => selectLandmarksForMap(mapLandmarks, { navigating: landmarkNavigationActive, travelledDistance, nearbyBehindMeters: 0 }), [mapLandmarks, landmarkNavigationActive, travelledDistance]);
  const renderedSegments = useMemo(() => landmarkProgressSegments(visibleLandmarks), [visibleLandmarks]);

  useEffect(() => {
    if (!container.current || mapRef.current) return;
    maplibregl.setWorkerUrl(new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).toString());
    const instance = new maplibregl.Map({ container: container.current, style: OPENFREEMAP_STYLE, center: start ? toLngLat(start) : DEFAULT_CENTER, zoom: 16, pitch: 45, attributionControl: false, canvasContextAttributes: { antialias: true } });
    mapRef.current = instance;
    setMap(instance);
    instance.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'top-left');
    instance.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: '<a href="https://openfreemap.org/" target="_blank">OpenFreeMap</a> · © <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap contributors</a>' }));
    let styleLoaded = false;
    const loaded = () => { styleLoaded = true; setReady(true); setError(''); };
    const failed = () => {
      if (!styleLoaded) setError('The map style could not be loaded. Check your connection and try again.');
    };
    const clicked = (event: maplibregl.MapMouseEvent) => clickHandler.current?.({ latitude: event.lngLat.lat, longitude: event.lngLat.lng });
    instance.on('load', loaded);
    instance.on('error', failed);
    instance.on('click', clicked);
    return () => { instance.remove(); mapRef.current = null; };
  }, []); // MapLibre owns its initial center; subsequent movement is handled below.

  useEffect(() => {
    if (!map || !container.current) return;
    const containerElement = container.current;
    const localizeControls = () => {
      const labels = { zoomIn: uiText(uiLanguage ?? 'English', 'Zoom in'), zoomOut: uiText(uiLanguage ?? 'English', 'Zoom out'), compass: uiText(uiLanguage ?? 'English', 'Reset bearing to north') };
      const controls: Array<[string, string]> = [
        ['.maplibregl-ctrl-zoom-in', labels.zoomIn],
        ['.maplibregl-ctrl-zoom-out', labels.zoomOut],
        ['.maplibregl-ctrl-compass', labels.compass],
      ];
      for (const [selector, label] of controls) {
        const button = containerElement.querySelector<HTMLButtonElement>(selector);
        if (button) {
          button.setAttribute('aria-label', label);
          button.setAttribute('title', label);
        }
      }
    };
    localizeControls();
    const observer = new MutationObserver(localizeControls);
    observer.observe(containerElement, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [map, uiLanguage]);

  useEffect(() => {
    if (!map || !container.current || typeof ResizeObserver === 'undefined') return;
    const element = container.current;
    let width = element.clientWidth;
    let height = element.clientHeight;
    const observer = new ResizeObserver(() => {
      const nextWidth = element.clientWidth;
      const nextHeight = element.clientHeight;
      if (width === nextWidth && height === nextHeight) return;
      width = nextWidth;
      height = nextHeight;
      map.resize();
      // Refit only in overview mode; never interfere with the chase camera.
      fitOverviewRef.current(0);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [map]);

  useEffect(() => { onReadyChange?.(ready); }, [ready, onReadyChange]);

  useEffect(() => {
    if (!map || !ready || !canFitOverview) return;
    const returningFromNavigation = overview.current !== null;
    overview.current = null;
    map.resize();
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    fitOverview(returningFromNavigation || reduced ? 0 : 600);
  }, [map, ready, canFitOverview, fitOverview]);

  // Explicit location clicks override the automatic route overview once,
  // without removing route geometry or interfering with the chase camera.
  useEffect(() => {
    if (!map || !ready || !canFitOverview || !locationFocus || appliedLocationFocus.current === locationFocus) return;
    const width = map.getContainer().clientWidth;
    if (!width) return;
    appliedLocationFocus.current = locationFocus;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const inset = Math.min(width * .65, Math.max(0, getOverviewLeftInset?.() ?? 0));
    map.stop();
    map.easeTo({
      center: toLngLat(locationFocus), zoom: Math.max(16, Math.min(18, map.getZoom())),
      pitch: 0, bearing: 0, padding: {top:0,right:0,bottom:0,left:0},
      offset: [inset / 2, 0], duration: reduced ? 0 : 650,
    });
  }, [map, ready, canFitOverview, locationFocus, getOverviewLeftInset]);

  // Lift the map's pitch ceiling only for walking; restore the original
  // ceiling when the user leaves walking mode or returns to the overview.
  useEffect(() => {
    if (!map || !ready) return;
    const walking = avatar === 'pedestrian' && (phase ? phase === 'entering' || phase === 'navigating' : navigating);
    if (walking && originalMaxPitch.current === null) {
      originalMaxPitch.current = map.getMaxPitch();
      if (originalMaxPitch.current < PEDESTRIAN_CHASE_PITCH) map.setMaxPitch(PEDESTRIAN_CHASE_PITCH);
    } else if (!walking && originalMaxPitch.current !== null) {
      const previous = originalMaxPitch.current;
      originalMaxPitch.current = null;
      if (map.getMaxPitch() !== previous) map.setMaxPitch(previous);
    }
  }, [map, ready, avatar, phase, navigating]);

  // Only this effect owns the camera while entering/exiting. The frame
  // controller is installed after entry and destroyed before exit.
  useEffect(() => {
    if (!map || !ready || !phase || cameraPhase.current === phase) return;
    cameraPhase.current = phase;
    if (phase === 'home') { setCameraState('preview'); return; }
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const duration = reduced ? 0 : NAVIGATION_TRANSITION_MS;
    if (phase === 'entering' && geometry.length && cumulativeDistances.length === geometry.length) {
      map.stop();
      overview.current = { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing(), padding: map.getPadding(), geometry };
      const target = chaseCameraTarget(geometry, cumulativeDistances, travelledDistance, chaseTuning, getNavigationHeight?.() || map.getContainer().clientHeight, map.getContainer().clientWidth, avatar);
      map.easeTo({ ...target, pitch: Math.min(target.pitch, map.getMaxPitch()), zoom: Math.max(map.getMinZoom(), Math.min(target.zoom, map.getMaxZoom())), duration, easing: t => t * t * (3 - 2 * t) });
      setCameraState('transitioning');
    } else if (phase === 'exiting') {
      map.stop();
      if (overview.current) {
        const { center, zoom, pitch, bearing, padding } = overview.current;
        map.easeTo({ center, zoom, pitch, bearing, padding, duration, easing: t => t * t * (3 - 2 * t) });
      }
      setCameraState('transitioning');
    } else if (phase === 'navigating') {
      map.stop();
      setCameraState('following');
    }
  }, [map, ready, phase, geometry, cumulativeDistances, travelledDistance, chaseTuning, getNavigationHeight, avatar]);

  useEffect(() => {
    if (!map || !ready || !chaseActive || !geometry.length || cumulativeDistances.length !== geometry.length) return;
    const controller = new NavigationPresentationController({
      map,
      setVehiclePose: pose => {
        const gait = gaitState.current;
        vehicleHandle.current?.update({ ...pose.coordinate, heading: pose.heading, speed: gait.speed, accuracy: currentLocation?.accuracy ?? 3, timestamp: Date.now() }, pose.heading, vehicleTuningRef.current, { distance: pose.distance, moving: (gait.status ?? 'navigating') === 'navigating' && gait.speed * gait.multiplier > .05 && pose.distance < (cumulativeDistances.at(-1) ?? 0) });
      },
      reducedMotion: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
      initialFollowing: phase === 'navigating',
      onDiagnostics: setDiagnostics,
      onCameraStateChange: setCameraState,
    });
    controller.updateTuning(chaseTuning, avatar);
    presentation.current = controller;
    return () => { controller.destroy(); if (presentation.current === controller) presentation.current = null; };
  }, [map, ready, chaseActive, geometry, cumulativeDistances, phase]);

  useEffect(() => {
    if (!chaseActive || !geometry.length || cumulativeDistances.length !== geometry.length) return;
    presentation.current?.updateSnapshot({ geometry, cumulativeDistances, routeLength: cumulativeDistances.at(-1) ?? 0, authoritativeDistance: travelledDistance, speedMps: currentLocation?.speed ?? 0, multiplier: simulationMultiplier, status: navigationStatus ?? 'navigating' });
  }, [cumulativeDistances, currentLocation?.speed, geometry, chaseActive, navigationStatus, simulationMultiplier, travelledDistance]);

  useEffect(() => { presentation.current?.updateTuning(chaseTuning, avatar); }, [chaseTuning, vehicleTuning, chaseActive, avatar]);

  useEffect(() => {
    if (!map || !ready) return;
    if (!map.getSource('location-accuracy')) {
      map.addSource('location-accuracy', { type: 'geojson', data: accuracyCircle(DEFAULT_MAP_COORDINATE, 0) });
      map.addLayer({ id: 'location-accuracy-fill', type: 'fill', source: 'location-accuracy', paint: { 'fill-color': '#9ce2c5', 'fill-opacity': 0.18 } });
      map.addLayer({ id: 'location-accuracy-line', type: 'line', source: 'location-accuracy', paint: { 'line-color': '#16825d', 'line-width': 1 } });
    }
    (map.getSource('location-accuracy') as GeoJSONSource).setData(accuracyCircle(currentLocation ?? DEFAULT_MAP_COORDINATE, currentLocation?.accuracy ?? 0));
  }, [currentLocation, map, ready]);

  const layerLocation = phase ? currentLocation ?? { ...(start ?? DEFAULT_MAP_COORDINATE), heading: null, speed: 0, accuracy: 0, timestamp: 0 } : currentLocation;
  const vehiclePanel = <VehicleTuningControls tuning={vehicleTuning} chaseTuning={chaseTuning} status={vehicleStatus} diagnostics={diagnostics} onTuningChange={setVehicleTuning} onChaseTuningChange={setChaseTuning} docked/>;
  const performancePanel = <section className="dev-diagnostic-block" aria-label={text("Rendering diagnostics")}><h3>{text("Rendering")}</h3><div className="dev-metric-grid"><div><span>{text("Performance")}</span><strong>{diagnostics?.fps.toFixed(1) ?? '—'} <small>{text("FPS")}</small></strong></div><div><span>{text("Render status")}</span><strong className="dev-status-value">{text(vehicleStatus)}</strong></div></div><dl><div><dt>{text('Heading')}</dt><dd>{diagnostics?.heading.toFixed(1) ?? '—'}°</dd></div><div><dt>{text('Camera')}</dt><dd>{diagnostics?.cameraState ?? 'preview'}</dd></div><div><dt>{text('Position')}</dt><dd>{diagnostics ? `${diagnostics.position.latitude.toFixed(5)}, ${diagnostics.position.longitude.toFixed(5)}` : '—'}</dd></div><div><dt>{text('Distance')}</dt><dd>{diagnostics?.distance.toFixed(1) ?? '—'} m</dd></div></dl></section>;
  const landmarkPanel = landmarkDiagnostics && <div className="navigation-landmark-diagnostics font-mono text-xs leading-5 text-white"><b className="text-emerald-300">{text("Landmark diagnostics")}</b><p>{text('Supabase fetched')}: {landmarkDiagnostics.supabaseFetched}</p><p>{text('Backend returned')}: {landmarkDiagnostics.backendReturned}</p><p>{text('Map rendered')}: {visibleLandmarks.length}</p><p>{text('RPC pages')}: {landmarkDiagnostics.pagesFetched}</p><p>{text('Backend segments')}: {landmarkDiagnostics.progressSegments.join(' · ')}</p><p>{text('Rendered segments')}: {renderedSegments.join(' · ')}</p></div>;
  return <div className={navigating ? "navigation-map-inner relative h-full w-full overflow-hidden" : "relative h-full min-h-[360px] w-full overflow-hidden rounded-2xl"}>
    <div ref={container} className="bolchaal-map h-full min-h-[360px] w-full" aria-label={text("Navigation map")} />
    {!ready && !error && <div className="pointer-events-none absolute inset-0 grid place-items-center bg-slate-100 text-sm text-slate-500">{text("Loading map…")}</div>}
    {error && <div role="alert" className="absolute left-1/2 top-4 z-10 w-[min(90%,28rem)] -translate-x-1/2 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800 shadow-lg">{uiMessage(uiLanguage ?? 'English', error)}</div>}
    {map && <><MapBuildings map={map} ready={ready}/><MapRouteLayers map={map} ready={ready} travelled={sections.travelled} remaining={sections.remaining} revealRouteId={revealRouteId} geometry={geometry} cumulativeDistances={cumulativeDistances} onRevealComplete={setDrawnRouteId}/><EndpointMarkers map={map} start={start} destination={destination} language={uiLanguage ?? 'English'}/><LandmarkMarkers map={map} landmarks={mapLandmarks} travelledDistance={travelledDistance} highlightedId={nextLandmarkId} active={landmarkNavigationActive} revealRouteId={revealRouteId} language={uiLanguage ?? 'English'}/><VehicleLayer avatar={avatar} map={map} ready={ready} location={layerLocation} tuning={vehicleTuning} onStatusChange={setVehicleStatus} presentationRef={vehicleHandle} visible={!phase || phase !== 'home'} controlled={chaseActive}/>{vehicleStatus === 'fallback' && <UserLocationMarker map={map} location={currentLocation} language={uiLanguage ?? 'English'}/>}</>}
    {map && <NavigationEffects map={map} ready={ready} active={!error && (navigating || phase === 'entering' || phase === 'navigating')} landmarks={visibleLandmarks} highlightedId={nextLandmarkId} destination={destination}/>}
    {ready && !error && routeSearch && <RouteSearchOverlay map={map} origin={currentLocation ?? (routeSearchOrigin === undefined ? start : routeSearchOrigin)} mode={routeSearch} navigating={navigating}/>}
    {developerDock && createPortal(<><div className="dev-camera-content">{map && vehiclePanel}</div><div className="dev-diagnostics-content">{performancePanel}{landmarkPanel}</div></>, developerDock)}
    {currentLocation && cameraState === 'exploring' && <button type="button" className="navigation-recenter absolute bottom-8 right-3 z-10 rounded-full bg-white px-4 py-2 text-sm font-bold text-emerald-800 shadow-lg" aria-label={text("Recenter map")} onClick={() => presentation.current?.recenter()}><span aria-hidden="true">◎</span> <span className="navigation-recenter-label">{text("Recenter")}</span></button>}
  </div>;
}
