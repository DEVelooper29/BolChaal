'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AudioLines, LocateFixed, MapPin, Mic, Navigation, Pause, Terminal, Volume2 } from 'lucide-react';
import type { LocationProviderMode, NavigationEvent } from '@/lib/navigation/types';
import type { AgentEvent, AgentResponse, AgentTurn, Coordinates, Destination, RouteResult } from '@/types';
import DeveloperConsole from '@/components/home/DeveloperConsole';
import NavigationView from '@/components/navigation/NavigationView';
import { useNavigation } from '@/hooks/useNavigation';
import { useNavigationTransition } from '@/hooks/useNavigationTransition';
import { useSharedMapBounds } from '@/hooks/useSharedMapBounds';
import { samplePresentationPose } from '@/lib/navigation/presentation';

const MapView = dynamic(() => import('@/components/MapView'), { ssr: false, loading: () => <div className="grid h-full min-h-[360px] place-items-center rounded-2xl bg-slate-100 text-slate-500">Loading map…</div> });

const EMPTY_GEOMETRY: Coordinates[] = [];
const languageCodes: Record<string, string> = { Kannada: 'kn', Hindi: 'hi', English: 'en' };
const formatDistance = (m: number) => m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
// Browser logs exclude transcript text, destination names, and precise location.
const clientLog = (event: string, fields: Record<string, string | number | boolean | undefined> = {}) => console.info('[ui]', event, fields);
const clientError = (event: string, fields: Record<string, string | number | boolean | undefined> = {}) => console.error('[ui]', event, fields);

export default function Home() {
  const [language, setLanguage] = useState('Kannada');
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('Tap the microphone and tell me where you want to go.');
  const [transcript, setTranscript] = useState('');
  const [start, setStart] = useState<Coordinates | null>(null);
  const [destination, setDestination] = useState<Destination | null>(null);
  const [route, setRoute] = useState<RouteResult | null>(null);
  const [spoken, setSpoken] = useState(false);
  const [error, setError] = useState('');
  const [choices, setChoices] = useState<AgentResponse['choices']>([]);
  const [choiceSetId, setChoiceSetId] = useState<string | null>(null);
  const [needsLocation, setNeedsLocation] = useState(false);
  const [retryAvailable, setRetryAvailable] = useState(false);
  const [retryTurn, setRetryTurn] = useState<AgentTurn | null>(null);
  const sending = useRef(false);
  const requestSequence = useRef(0);
  const { phase, mode: navigationMode, enter: enterNavigation, exit: exitNavigation } = useNavigationTransition();
  const [mapReady, setMapReady] = useState(false);
  const [pendingVoiceStart, setPendingVoiceStart] = useState(false);
  const startPending = useRef(false);
  const homeMapSlot = useRef<HTMLDivElement>(null);
  const homeFloatingPane = useRef<HTMLElement>(null);
  const getOverviewLeftInset = useCallback(() => {
    if (!window.matchMedia('(min-width: 1024px)').matches) return 0;
    const pane = homeFloatingPane.current?.getBoundingClientRect();
    const slot = homeMapSlot.current?.getBoundingClientRect();
    return pane && slot ? Math.max(0, pane.right - slot.left) : 0;
  }, []);
  const navigationMapSlot = useRef<HTMLDivElement>(null);
  const bounds = useSharedMapBounds(phase, homeMapSlot, navigationMapSlot);
  const getNavigationHeight = useCallback(() => navigationMapSlot.current?.clientHeight ?? 0, []);
  const [navigationDeveloperDock, setNavigationDeveloperDock] = useState<HTMLDivElement | null>(null);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [homeDeveloperDock, setHomeDeveloperDock] = useState<HTMLDivElement | null>(null);
  const lastNavigationUpdate = useRef(0);
  const pendingNavigationLocation = useRef<NonNullable<NavigationEvent['location']> | null>(null);
  const navigationPumpRunning = useRef(false);
  const mapPickerRef = useRef<((point: Coordinates) => void) | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => () => { streamRef.current?.getTracks().forEach(t => t.stop()); window.speechSynthesis?.cancel(); }, []);

  useEffect(() => {
    if (phase === 'home' && mapReady && route && pendingVoiceStart) {
      setPendingVoiceStart(false);
      lastNavigationUpdate.current = 0;
      pendingNavigationLocation.current = null;
      enterNavigation('gps');
    }
  }, [phase, mapReady, route, pendingVoiceStart, enterNavigation]);
  useEffect(() => {
    if (phase === 'home') return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [phase === 'home']);

  const speak = useCallback((text: string, replyLanguage = language) => {
    if (!('speechSynthesis' in window)) { setStatus('Speech playback is not supported in this browser.'); return; }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const lang = replyLanguage === 'Kannada' ? 'kn-IN' : replyLanguage === 'Hindi' ? 'hi-IN' : 'en-IN';
    utterance.lang = lang;
    utterance.rate = 0.92;
    const voices = window.speechSynthesis.getVoices();
    const match = voices.find(v => v.lang.toLowerCase() === lang.toLowerCase()) || voices.find(v => v.lang.toLowerCase().startsWith(lang.slice(0, 2)));
    if (match) utterance.voice = match;
    utterance.onstart = () => setSpoken(true);
    utterance.onend = () => setSpoken(false);
    utterance.onerror = () => setSpoken(false);
    window.speechSynthesis.speak(utterance);
  }, [language]);

  const getLocation = useCallback((): Promise<Coordinates> => new Promise((resolve, reject) => {
    if (!navigator.geolocation) { clientError('geolocation_unsupported'); return reject(new Error('Geolocation is not supported by this browser.')); }
    clientLog('geolocation_started');
    navigator.geolocation.getCurrentPosition(
      p => { const coords = { latitude: p.coords.latitude, longitude: p.coords.longitude }; clientLog('geolocation_completed', { accuracyMeters: Math.round(p.coords.accuracy) }); setStart(coords); resolve(coords); },
      e => { clientError('geolocation_failed', { code: e.code }); reject(new Error(e.code === 1 ? 'Please allow location access to start navigation.' : 'Could not get your location. Try again in an open area.')); },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 }
    );
  }), []);

  const submit = useCallback(async (event: AgentEvent, coordinates?: Coordinates, existing?: AgentTurn, traceId?: string) => {
    if (sending.current) return null;
    const backgroundUpdate = event.event === 'navigation_update';
    const sequence = ++requestSequence.current;
    sending.current = true;
    if (!backgroundUpdate) { setBusy(true); setError(''); window.speechSynthesis?.cancel(); setSpoken(false); }
    const sessionId = sessionStorage.getItem('bolchaal-session') || crypto.randomUUID();
    sessionStorage.setItem('bolchaal-session', sessionId);
    const turn = existing || { ...event, sessionId, turnId: traceId || crypto.randomUUID(), language, coordinates };
    clientLog('agent_started', { trace: turn.turnId, event: turn.event, hasLocation: !!turn.coordinates });
    try {
      const response = await fetch('/agent/turn', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Request-ID': turn.turnId }, body: JSON.stringify(turn) });
      if (!response.ok) throw new Error('The navigation assistant is unavailable. Try again.');
      const result: AgentResponse = await response.json();
      if (sequence !== requestSequence.current) return null;
      setRetryTurn(null); setChoices(result.choices); setChoiceSetId(result.choiceSetId);
      setNeedsLocation(result.needsLocation); setRetryAvailable(result.retryAvailable);
      // A progress response repeats the saved route. Replacing it would make
      // useNavigation recreate and stop the simulation provider every tick.
      if (!backgroundUpdate) {
        setDestination(previous => result.destination ?? (phase !== 'home' || event.event === 'navigation_start' ? previous : null));
        setRoute(previous => result.route && previous?.routeId === result.route.routeId ? previous : result.route ?? (phase !== 'home' || event.event === 'navigation_start' ? previous : null));
        if (result.start) setStart(result.start);
      }
      if (result.reply) { setStatus(result.reply); if (event.event !== 'restore') speak(result.reply, result.language); }
      if (phase === 'home' && result.status === 'navigation_active' && event.event === 'text' && result.route) setPendingVoiceStart(true);
      if (result.status === 'arrived') {
        setStatus(result.reply || `You have reached ${result.destination?.name ?? 'your destination'}.`);
        pendingNavigationLocation.current = null;
        setPendingVoiceStart(false);
        exitNavigation();
      }
      if (event.event === 'text') setTranscript('');
      return result;
    } catch (cause) {
      if (sequence !== requestSequence.current) return null;
      const message = cause instanceof Error ? cause.message : 'The request failed.';
      setError(message); setStatus(message); setRetryTurn(turn); clientError('agent_failed', { trace: turn.turnId });
      return null;
    } finally { sending.current = false; if (!backgroundUpdate && sequence === requestSequence.current) setBusy(false); }
  }, [language, speak, exitNavigation, phase]);

  const restore = useRef(submit);
  useEffect(() => {
    const preferredLanguage = sessionStorage.getItem('bolchaal-language');
    if (preferredLanguage && preferredLanguage in languageCodes) setLanguage(preferredLanguage);
    if (sessionStorage.getItem('bolchaal-session')) void restore.current({ event: 'restore' });
  }, []);

  const processAudio = useCallback(async (blob: Blob) => {
    setBusy(true); setError('');
    clientLog('audio_processing_started', { bytes: blob.size, mimeType: blob.type || 'unknown' });
    try {
      const form = new FormData(); form.append('audio', blob, 'bolchaal-recording.webm'); form.append('language', languageCodes[language] || '');
      setStatus('Understanding your voice…');
      const transcription = await fetch('/api/transcribe', { method: 'POST', body: form });
      const transcriptionData = await transcription.json();
      clientLog('transcription_response', { status: transcription.status, ok: transcription.ok, transcriptCharacters: String(transcriptionData.text || '').length });
      if (!transcription.ok) throw new Error(transcriptionData.error || 'Speech recognition failed.');
      const text = String(transcriptionData.text || '').trim();
      if (!text) throw new Error('I could not hear that clearly. Please try again.');
      setTranscript(text);
      setStatus('Sending your request…');
      await submit({ event: 'text', text }, start ?? undefined, undefined, crypto.randomUUID());
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Something went wrong.';
      clientError('audio_processing_failed', { reason: message });
      setError(message); setStatus(message); speak(message);
    } finally { clientLog('audio_processing_finished'); setBusy(false); }
  }, [language, start, submit]);

  const beginRecording = async () => {
    setError('');
    clientLog('recording_permission_requested');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      recorderRef.current = recorder; chunksRef.current = [];
      recorder.ondataavailable = e => { if (e.data.size) chunksRef.current.push(e.data); };
      recorder.onstop = () => {
        stream.getTracks().forEach(t => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        void processAudio(blob);
      };
      recorder.start(); clientLog('recording_started', { mimeType: recorder.mimeType || 'unknown' }); setListening(true); setStatus('Listening… Tap stop when you are done speaking.');
    } catch (e) { clientError('recording_start_failed', { reason: e instanceof Error ? e.name : 'unknown' }); setError('Microphone permission is required. Please allow microphone access and try again.'); }
  };

  const stopRecording = () => { const recorder = recorderRef.current; if (!recorder || recorder.state === 'inactive') return; clientLog('recording_stop_requested'); recorder.stop(); setListening(false); setStatus('Processing your voice…'); };

  const requestLocation = async () => {
    try { setStatus('Getting your current location…'); const coordinates = await getLocation(); if (needsLocation) await submit({ event: 'location' }, coordinates); else setStatus('Your location is ready. Tell me your destination.'); }
    catch (e) { const m = e instanceof Error ? e.message : 'Location unavailable.'; setError(m); setStatus(m); }
  };

  const simulationEnabled = process.env.NODE_ENV !== 'production' || process.env.NEXT_PUBLIC_ENABLE_SIMULATION === 'true';
  const acceptSimulationRoute = (simulationRoute: RouteResult, source: Coordinates, target: Coordinates) => {
    setStart(source);
    setDestination({ id: 'simulation-destination', name: 'Simulation destination', ...target, source: 'bolchaal' });
    setRoute(simulationRoute);
    setStatus('Actual OSRM route loaded. Start simulation when ready.');
  };

  const beginNavigation = async (mode: LocationProviderMode) => {
    if (startPending.current || phase !== 'home' || !route || !mapReady || sending.current) return;
    startPending.current = true;
    lastNavigationUpdate.current = 0;
    pendingNavigationLocation.current = null;
    try {
      // The developer console can supply an OSRM route without an agent session.
      if (mode === 'simulation' && destination?.id === 'simulation-destination') {
        enterNavigation(mode);
        return;
      }
      const result = await submit({ event: 'navigation_start' }, start ?? undefined);
      if (result?.status === 'navigation_active') enterNavigation(mode);
    } finally { startPending.current = false; }
  };

  const queueNavigationUpdate = useCallback((location: NonNullable<NavigationEvent['location']>) => {
    pendingNavigationLocation.current = location;
    if (navigationPumpRunning.current) return;
    navigationPumpRunning.current = true;
    void (async () => {
      try {
        while (pendingNavigationLocation.current) {
          if (sending.current) {
            await new Promise(resolve => window.setTimeout(resolve, 100));
            continue;
          }
          const next = pendingNavigationLocation.current;
          pendingNavigationLocation.current = null;
          await submit({ event: 'navigation_update', accuracy: next.accuracy }, {
            latitude: next.latitude, longitude: next.longitude,
          });
        }
      } finally {
        navigationPumpRunning.current = false;
      }
    })();
  }, [submit]);

  const onNavigationEvent = useCallback((event: NavigationEvent) => {
    if (navigationMode === 'simulation' && destination?.id === 'simulation-destination') return;
    if (event.type === 'NAVIGATION_STOPPED') {
      pendingNavigationLocation.current = null;
      void (async () => {
        while (sending.current) await new Promise(resolve => window.setTimeout(resolve, 100));
        await submit({ event: 'navigation_stop' });
      })();
      return;
    }
    if (event.type !== 'LOCATION_UPDATED' && event.type !== 'DESTINATION_REACHED') return;
    if (!event.location) return;
    const interval = navigationMode === 'simulation' ? 1000 : Number(process.env.NEXT_PUBLIC_NAVIGATION_UPDATE_INTERVAL_MS || 10000);
    const now = Date.now();
    if (event.type !== 'DESTINATION_REACHED' && now - lastNavigationUpdate.current < interval) return;
    lastNavigationUpdate.current = now;
    queueNavigationUpdate(event.location);
  }, [navigationMode, destination?.id, queueNavigationUpdate, submit]);

  const navigationRoute = navigationMode ? route : null;
  const { state: navState, controls } = useNavigation({ route: navigationRoute, mode: navigationMode ?? undefined, onEvent: onNavigationEvent });
  useEffect(() => {
    if (phase === 'navigating' && navigationRoute) controls.start();
    if (phase === 'exiting') controls.stop(false);
  }, [phase, navigationRoute, controls.start, controls.stop]);
  const endNavigation = () => {
    if (!exitNavigation()) return;
    pendingNavigationLocation.current = null;
    controls.stop();
  };
  const previewPose = navigationRoute?.geometry.length && navigationRoute.cumulativeDistances.length === navigationRoute.geometry.length
    ? samplePresentationPose(navigationRoute.geometry, navigationRoute.cumulativeDistances, navState.distanceTravelled) : null;
  const vehicleLocation = navState.currentLocation ?? (previewPose ? { ...previewPose.coordinate, heading: previewPose.heading, speed: 0, accuracy: 0, timestamp: 0 } : null);

  return <div className="shared-navigation" data-phase={phase}>
  <main className="home-layout min-h-screen" inert={phase !== 'home'}>
    <header className="home-header border-b border-emerald-100 bg-white">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <div className="home-brand">
          <span className="home-brand-icon" aria-hidden="true"><AudioLines size={23} strokeWidth={2.25}/></span>
          <div><div className="home-brand-name">BolChaal<span>.</span></div><div className="home-brand-tagline">Speak your way there</div></div>
        </div>
        <div className="home-header-actions">
          <span className="home-location"><MapPin size={14} aria-hidden="true"/><span>Bengaluru</span></span>
          {simulationEnabled && <button type="button" className="home-console-toggle" aria-label={consoleOpen ? 'Close developer console' : 'Open developer console'} aria-expanded={consoleOpen} title={consoleOpen ? 'Close developer console' : 'Open developer console'} onClick={() => setConsoleOpen(open => !open)}>
            <Terminal size={17} strokeWidth={1.9} aria-hidden="true"/><span>Dev tools</span>
          </button>}
        </div>
      </div>
    </header>
    <div className="home-stage mx-auto grid max-w-7xl gap-5 px-4 py-5 sm:px-6 lg:grid-cols-[380px_1fr] lg:py-8">
      <section ref={homeFloatingPane} id="voice-navigation" aria-label="Voice navigation and route details" className="home-floating-pane order-2 space-y-4 lg:order-1">
        <div className="rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
          <div className="mb-4 flex items-center justify-between"><div><p className="text-sm font-semibold text-emerald-700">VOICE NAVIGATION</p><h1 className="mt-1 text-2xl font-bold">Where to?</h1></div><div className="rounded-2xl bg-mint p-3 text-emerald-800"><Navigation size={24}/></div></div>
          <label className="mb-2 block text-sm font-medium text-slate-600" htmlFor="language">Conversation language</label>
          <select id="language" value={language} onChange={e => { setLanguage(e.target.value); sessionStorage.setItem('bolchaal-language', e.target.value); }} className="mb-4 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm outline-none focus:border-emerald-600">
            <option>Kannada</option><option>Hindi</option><option>English</option>
          </select>
          <div className="rounded-2xl bg-emerald-50 p-4 text-center">
            <button onClick={listening ? stopRecording : beginRecording} disabled={busy} aria-label={listening ? 'Stop recording' : 'Start recording'} className={`mx-auto grid h-24 w-24 place-items-center rounded-full text-white shadow-lg transition ${listening ? 'bg-rose-500 hover:bg-rose-600' : 'bg-emerald-700 hover:bg-emerald-800'} disabled:cursor-not-allowed disabled:opacity-50`}>
              {listening ? <Pause size={34}/> : <Mic size={36}/>}
            </button>
            <p className="mt-3 font-semibold text-emerald-950">{listening ? 'Listening — tap to stop' : busy ? 'Working on it…' : 'Tap and speak'}</p>
            <p className="mt-1 text-xs text-emerald-800">Example: “Take me to XYZ Medical Store”</p>
          </div>
          <div className="mt-4 flex gap-2">
            <button onClick={requestLocation} disabled={busy || listening} className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"><LocateFixed size={17}/> {needsLocation ? 'Share location to continue' : 'Set my location'}</button>
            <button onClick={() => { window.speechSynthesis?.cancel(); setSpoken(false); }} className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"><Volume2 size={17}/> Stop audio</button>
          </div>
          <form className="mt-4 rounded-xl bg-slate-50 p-3" onSubmit={event => { event.preventDefault(); const text = transcript.trim(); if (text) void submit({ event: 'text', text }, start ?? undefined); }}>
            <label htmlFor="heard-input" className="text-xs font-semibold uppercase tracking-wide text-slate-500">Heard</label>
            <div className="mt-2 flex gap-2">
              <input id="heard-input" aria-label="Heard transcript or typed request" value={transcript} maxLength={1000} onChange={event => setTranscript(event.target.value)} placeholder="Type what you want to say…" className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-emerald-600"/>
              <button type="submit" disabled={busy || listening || !transcript.trim()} className="rounded-xl bg-emerald-800 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">Send</button>
            </div>
          </form>
          {error && <p role="alert" className="mt-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        </div>
        <div className="rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-800"><AudioLines size={18} className="text-emerald-700"/> Assistant</div>
          <p aria-live="polite" className="mt-3 text-sm leading-6 text-slate-700">{status}</p>
          {choices.length > 0 && <ol className="mt-3 space-y-2">{choices.map((choice, index) => <li key={choice.id}><button disabled={busy || listening} onClick={() => void submit({ event: 'choice', candidateId: choice.id, choiceSetId: choiceSetId ?? undefined }, start ?? undefined)} className="w-full rounded-xl border border-slate-200 p-3 text-left text-sm hover:bg-slate-50 disabled:opacity-50"><span className="font-semibold">{index + 1}. {choice.name}</span>{choice.nearby?.length ? <span className="mt-1 block text-xs text-slate-600">Near {choice.nearby.map(item => item.name).join(', ')}</span> : null}</button></li>)}</ol>}
          {(retryTurn || retryAvailable) && <button disabled={busy || listening} onClick={() => retryTurn ? void submit(retryTurn, undefined, retryTurn) : void submit({ event: 'retry' })} className="mt-3 rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold disabled:opacity-50">Retry</button>}
          {spoken && <p className="mt-2 flex items-center gap-2 text-xs font-medium text-emerald-700"><Volume2 size={14}/> Speaking…</p>}
        </div>
        {destination && route && <div className="rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
          <p className="text-xs font-bold uppercase tracking-wide text-emerald-700">Your destination</p><h2 className="mt-1 text-lg font-bold">{destination.name}</h2>
          <div className="mt-3 grid grid-cols-2 gap-3"><div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Distance</p><p className="mt-1 text-lg font-bold">{formatDistance(route.distanceMeters)}</p></div><div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Estimated time</p><p className="mt-1 text-lg font-bold">{Math.round(route.durationSeconds / 60)} min</p></div></div>
          {route.landmarks.length > 0 && <div className="mt-4"><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Helpful reference points along route</p><ul className="mt-2 space-y-2">{route.landmarks.map((l, i) => <li key={`${l.name}-${i}`} className="flex items-center gap-2 text-sm"><span className="grid h-6 w-6 place-items-center rounded-full bg-mint text-xs font-bold text-emerald-800">{i + 1}</span>{l.name}</li>)}</ul></div>}
          <button disabled={busy || !mapReady || phase !== 'home'} onClick={() => { void beginNavigation('gps'); }} className="mt-4 w-full rounded-xl bg-emerald-800 px-4 py-3 font-bold text-white">Start navigation</button>
          {simulationEnabled && <button disabled={busy || !mapReady || phase !== 'home'} onClick={() => { void beginNavigation('simulation'); }} className="mt-2 w-full rounded-xl border border-emerald-800 px-4 py-3 font-bold text-emerald-900">Start simulated navigation</button>}
          <p className="mt-4 text-xs text-slate-400">{route.attribution}</p>
        </div>}
      </section>
      <section className="home-map-shell order-1 min-h-[380px] lg:order-2 lg:min-h-[650px]"><div ref={homeMapSlot} className="home-map-slot h-[52vh] min-h-[380px] overflow-hidden rounded-3xl bg-slate-200 shadow-sm ring-1 ring-slate-200 lg:h-[calc(100vh-150px)]" aria-hidden="true"/><p className="mt-2 px-1 text-xs text-slate-500">Map tiles by OpenFreeMap. Map data © OpenStreetMap contributors. Prototype routing via OSRM.</p></section>
    </div>
    <footer className="mx-auto max-w-7xl px-4 pb-6 text-center text-xs text-slate-400 sm:px-6">BolChaal is an experimental prototype. Always verify directions and surroundings while travelling.</footer>
    {simulationEnabled && <DeveloperConsole open={consoleOpen} onOpenChange={setConsoleOpen}
          onRoute={acceptSimulationRoute}
          mapToolsRef={setHomeDeveloperDock}
          registerMapPicker={handler => {
            mapPickerRef.current = handler;
            setStatus(handler ? 'Click the map to set that simulation coordinate.' : 'Simulation coordinate selected.');
          }}
        />}
  </main>
  <div className="shared-map-host" style={bounds ? { ...bounds, visibility: 'visible' } : { visibility: 'hidden' }}>
    <MapView start={route?.snappedStart ?? start} destination={route?.snappedDestination ?? destination}
      geometry={route?.geometry ?? EMPTY_GEOMETRY} cumulativeDistances={route?.cumulativeDistances} landmarks={route?.landmarks} landmarkDiagnostics={route?.landmarkDiagnostics}
      phase={phase} navigating={phase !== 'home'} navigationStatus={navState.status} travelledDistance={phase === 'home' ? 0 : navState.distanceTravelled}
      currentLocation={phase === 'home' ? null : vehicleLocation} simulationMultiplier={navState.simulationMultiplier} nextLandmarkId={navState.nextLandmark?.id}
      developerDock={phase === 'home' ? (simulationEnabled ? homeDeveloperDock : null) : navigationDeveloperDock}
      onMapClick={point => { if (phase === 'home') mapPickerRef.current?.(point); }} onReadyChange={setMapReady} getNavigationHeight={getNavigationHeight} getOverviewLeftInset={getOverviewLeftInset}/>
  </div>
  {navigationMode && route && <main className="navigation-page shared-navigation-page" inert={phase !== 'navigating'}>
    <NavigationView mode={navigationMode} state={navState} controls={controls} mapSlotRef={navigationMapSlot} developerDockRef={setNavigationDeveloperDock} onClose={endNavigation}
      voice={{ listening, busy, speaking: spoken, error, onToggle: listening ? stopRecording : () => { void beginRecording(); }, onStopSpeaking: () => { window.speechSynthesis?.cancel(); setSpoken(false); } }}/>
  </main>}
  </div>;
}
