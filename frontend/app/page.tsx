'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AudioLines, LocateFixed, MapPin, Mic, Navigation, Pause, Settings2, Volume2 } from 'lucide-react';
import type { LocationProviderMode, NavigationEvent, NavigationState } from '@/lib/navigation/types';
import type { AgentEvent, AgentResponse, AgentTurn, Coordinates, Destination, RouteResult } from '@/types';
import HomeSidebar from '@/components/home/HomeSidebar';
import DeveloperConsole from '@/components/home/DeveloperConsole';

const MapView = dynamic(() => import('@/components/MapView'), { ssr: false, loading: () => <div className="grid h-full min-h-[360px] place-items-center rounded-2xl bg-slate-100 text-slate-500">Loading map…</div> });
const NavigationView = dynamic(() => import('@/components/navigation/NavigationView'), { ssr: false });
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
  const [navigationMode, setNavigationMode] = useState<LocationProviderMode | null>(null);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [homeDeveloperDock, setHomeDeveloperDock] = useState<HTMLDivElement | null>(null);
  const navigationState = useRef<NavigationState | null>(null);
  const lastNavigationUpdate = useRef(0);
  const pendingNavigationLocation = useRef<NonNullable<NavigationEvent['location']> | null>(null);
  const navigationPumpRunning = useRef(false);
  const onNavigationState = useCallback((state: NavigationState | null) => { navigationState.current = state; }, []);
  const mapPickerRef = useRef<((point: Coordinates) => void) | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const speechRun = useRef(0);

  useEffect(() => () => { speechRun.current += 1; streamRef.current?.getTracks().forEach(t => t.stop()); window.speechSynthesis?.cancel(); }, []);

  const speak = useCallback((text: string, replyLanguage = language, segments?: string[]) => {
    if (!('speechSynthesis' in window)) { setStatus('Speech playback is not supported in this browser.'); return; }
    const run = ++speechRun.current;
    window.speechSynthesis.cancel();
    const lang = replyLanguage === 'Kannada' ? 'kn-IN' : replyLanguage === 'Hindi' ? 'hi-IN' : 'en-IN';
    const voices = window.speechSynthesis.getVoices();
    const match = voices.find(v => v.lang.toLowerCase() === lang.toLowerCase()) || voices.find(v => v.lang.toLowerCase().startsWith(lang.slice(0, 2)));
    const queue = segments?.length ? segments : [text];
    const play = (index: number) => {
      if (run !== speechRun.current || index >= queue.length) { setSpoken(false); return; }
      const utterance = new SpeechSynthesisUtterance(queue[index]);
      utterance.lang = lang; utterance.rate = 0.92;
      if (match) utterance.voice = match;
      utterance.onstart = () => { if (run === speechRun.current) setSpoken(true); };
      utterance.onend = () => {
        if (run !== speechRun.current) return;
        if (index + 1 < queue.length) window.setTimeout(() => play(index + 1), 1000);
        else setSpoken(false);
      };
      utterance.onerror = () => { if (run === speechRun.current) setSpoken(false); };
      window.speechSynthesis.speak(utterance);
    };
    play(0);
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
    if (!backgroundUpdate) { speechRun.current += 1; setBusy(true); setError(''); window.speechSynthesis?.cancel(); setSpoken(false); }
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
        setDestination(result.destination); setRoute(result.route);
        if (result.start) setStart(result.start);
      }
      if (result.reply) { setStatus(result.reply); if (event.event !== 'restore') speak(result.reply, result.language, result.speechSegments); }
      if (result.status === 'navigation_active' && event.event === 'text') setNavigationMode('gps');
      if (result.status === 'arrived') {
        setStatus(result.reply || `You have reached ${result.destination?.name ?? 'your destination'}.`);
        pendingNavigationLocation.current = null;
        setNavigationMode(null);
      }
      if (event.event === 'text') setTranscript('');
      return result;
    } catch (cause) {
      if (sequence !== requestSequence.current) return null;
      const message = cause instanceof Error ? cause.message : 'The request failed.';
      setError(message); setStatus(message); setRetryTurn(turn); clientError('agent_failed', { trace: turn.turnId });
      return null;
    } finally { sending.current = false; if (!backgroundUpdate && sequence === requestSequence.current) setBusy(false); }
  }, [language, speak]);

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
    lastNavigationUpdate.current = 0;
    pendingNavigationLocation.current = null;
    const result = await submit({ event: 'navigation_start' }, start ?? undefined);
    if (result?.status === 'navigation_active') setNavigationMode(mode);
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
          await submit({ event: 'navigation_update', accuracy: next.accuracy, speed: next.speed ?? undefined }, {
            latitude: next.latitude, longitude: next.longitude,
          });
        }
      } finally {
        navigationPumpRunning.current = false;
      }
    })();
  }, [submit]);

  const onNavigationEvent = useCallback((event: NavigationEvent) => {
    if (event.type === 'NAVIGATION_STOPPED') {
      pendingNavigationLocation.current = null;
      void submit({ event: 'navigation_stop' });
      return;
    }
    if (event.type !== 'LOCATION_UPDATED' && event.type !== 'DESTINATION_REACHED') return;
    if (!event.location) return;
    const interval = navigationMode === 'simulation' ? 1000 : Number(process.env.NEXT_PUBLIC_NAVIGATION_UPDATE_INTERVAL_MS || 10000);
    const now = Date.now();
    if (event.type !== 'DESTINATION_REACHED' && now - lastNavigationUpdate.current < interval) return;
    lastNavigationUpdate.current = now;
    queueNavigationUpdate(event.location);
  }, [navigationMode, queueNavigationUpdate, submit]);

  if (navigationMode && route) return <main className="navigation-page"><NavigationView route={route} mode={navigationMode} onNavigationEvent={onNavigationEvent} onNavigationState={onNavigationState} onClose={() => setNavigationMode(null)} voice={{ listening, busy, speaking: spoken, error, onToggle: listening ? stopRecording : () => { void beginRecording(); }, onStopSpeaking: () => { speechRun.current += 1; window.speechSynthesis?.cancel(); setSpoken(false); } }}/></main>;

  return <main className="home-layout min-h-screen">
    <HomeSidebar onConsole={() => setConsoleOpen(true)}/>
    <header className="border-b border-emerald-100 bg-white">
      <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-4 sm:px-6">
        <div><div className="text-xl font-black tracking-tight text-emerald-900">BolChaal<span className="text-emerald-600">.</span></div><div className="text-xs text-slate-500">Speak your way there</div></div>
        <div id="settings" className="flex items-center gap-3 text-xs font-medium text-slate-600"><span className="hidden items-center gap-1.5 sm:flex"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500"/><MapPin size={14}/> Bengaluru</span><button type="button" aria-label="Settings" className="grid h-8 w-8 place-items-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200"><Settings2 size={16}/></button></div>
      </div>
    </header>
    <div className="mx-auto grid max-w-7xl gap-5 px-4 py-5 sm:px-6 lg:grid-cols-[380px_1fr] lg:py-8">
      <section id="voice-navigation" className="order-2 space-y-4 lg:order-1">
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
            <button onClick={() => { speechRun.current += 1; window.speechSynthesis?.cancel(); setSpoken(false); }} className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"><Volume2 size={17}/> Stop audio</button>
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
          <button onClick={() => { void beginNavigation('gps'); }} className="mt-4 w-full rounded-xl bg-emerald-800 px-4 py-3 font-bold text-white">Start navigation</button>
          {simulationEnabled && <button onClick={() => { void beginNavigation('simulation'); }} className="mt-2 w-full rounded-xl border border-emerald-800 px-4 py-3 font-bold text-emerald-900">Start simulated navigation</button>}
          <p className="mt-4 text-xs text-slate-400">{route.attribution}</p>
        </div>}
      </section>
      <section className="order-1 min-h-[380px] lg:order-2 lg:min-h-[650px]"><div className="h-[52vh] min-h-[380px] overflow-hidden rounded-3xl bg-slate-200 shadow-sm ring-1 ring-slate-200 lg:h-[calc(100vh-150px)]"><MapView start={start} destination={destination ? { latitude: destination.latitude, longitude: destination.longitude } : null} geometry={route?.geometry || []} cumulativeDistances={route?.cumulativeDistances} landmarks={route?.landmarks} landmarkDiagnostics={route?.landmarkDiagnostics} developerDock={simulationEnabled ? homeDeveloperDock : null} onMapClick={point => mapPickerRef.current?.(point)}/></div><p className="mt-2 px-1 text-xs text-slate-500">Map tiles by OpenFreeMap. Map data © OpenStreetMap contributors. Prototype routing via OSRM.</p></section>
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
  </main>;
}
