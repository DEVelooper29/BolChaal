'use client';

import dynamic from 'next/dynamic';
import { useAuth, useUiLanguage } from '@/providers/AuthProvider';
import { LoginModal } from '@/components/auth/LoginModal';
import { AccountChip } from '@/components/auth/AccountChip';
import LoadingScreen from '@/components/LoadingScreen';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUp, AudioLines, Bike, CarFront, Footprints, ChevronDown, CircleHelp, Keyboard, MapPin, Mic, Navigation, Pause, PlayCircle, Route, Sparkles, Terminal, Volume2 } from 'lucide-react';
import type { LocationProviderMode, NavigationEvent } from '@/lib/navigation/types';
import type { AgentEvent, AgentResponse, AgentTurn, Coordinates, Destination, RouteResult, TravelMode } from '@/types';
import DeveloperConsole, { type PanePreview } from '@/components/home/DeveloperConsole';
import PrototypeBanner from '@/components/PrototypeBanner';
import OnboardingTour from '@/components/home/OnboardingTour';
import LandmarkOnboarding from '@/components/home/LandmarkOnboarding';
import LandmarkFeedback from '@/components/home/LandmarkFeedback';
import LanguageMenu from '@/components/home/LanguageMenu';
import LanguageSetup from '@/components/home/LanguageSetup';
import { formatUiNumber, uiMessage, uiText, type UiLanguage } from '@/lib/i18n';
import MobileChoiceSheet from '@/components/home/MobileChoiceSheet';
import LocationModePicker from '@/components/home/LocationModePicker';
import { FALLBACK_LANGUAGES, type LanguageOption } from '@/lib/languages';
import { SIDDAPURA_DEMO_LOCATION, DEMO_DESTINATION_EXAMPLE } from '@/lib/navigation/demoLocation';
import NavigationView from '@/components/navigation/NavigationView';
import { useNavigation } from '@/hooks/useNavigation';
import { useArrivalReturn } from '@/hooks/useArrivalReturn';
import { useNavigationTransition } from '@/hooks/useNavigationTransition';
import { useSharedMapBounds } from '@/hooks/useSharedMapBounds';
import { samplePresentationPose } from '@/lib/navigation/presentation';
import { arrivalMessage } from '@/lib/navigation/arrival';
import { simulationAvatar, type NavigationAvatar } from '@/lib/map/navigationAvatars';
import { mergePreviewRoute, requestAgentTurn, type RoutePreview } from '@/lib/agentStream';

function MapLoadingFallback() {
  const language = useUiLanguage();
  return <div className="grid h-full min-h-[360px] place-items-center rounded-2xl bg-slate-100 text-slate-500">{uiText(language, 'Loading map…')}</div>;
}
const MapView = dynamic(() => import('@/components/MapView'), { ssr: false, loading: () => <MapLoadingFallback/> });

const EMPTY_GEOMETRY: Coordinates[] = [];
const formatDistance = (m: number, language: UiLanguage) => m >= 1000
  ? `${formatUiNumber(m / 1000, language)} ${language === 'Hindi' ? 'किमी' : 'km'}`
  : `${formatUiNumber(Math.round(m), language)} ${language === 'Hindi' ? 'मीटर' : 'm'}`;
// Browser logs exclude transcript text, destination names, and precise location.
const clientLog = (event: string, fields: Record<string, string | number | boolean | undefined> = {}) => console.info('[ui]', event, fields);
const clientError = (event: string, fields: Record<string, string | number | boolean | undefined> = {}) => console.error('[ui]', event, fields);
type SpeechPriority = 'critical' | 'turn' | 'landmark' | 'navigation' | 'conversation';
type SpeechJob = { text: string; locale: string; languageCode: string; priority: SpeechPriority; deadline?: number | null; onComplete?: () => void };

const SERVICE_CHECK_INTERVAL_MS = 5000;
const SERVICE_CHECK_TIMEOUT_MS = 15000;

async function checkServiceHealth(path: string): Promise<boolean> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), SERVICE_CHECK_TIMEOUT_MS);
  try {
    const response = await fetch(path, { cache: 'no-store', signal: controller.signal });
    if (!response.ok) return false;
    const payload = await response.json().catch(() => null);
    return payload?.status === 'ok';
  } catch {
    return false;
  } finally {
    window.clearTimeout(timeout);
  }
}

export default function Home() {
  const { session, loading, showLogin, uiLanguage } = useAuth();
  if (loading) return <LoadingScreen/>;
  return <><div className="auth-app-content" inert={showLogin || (Boolean(session) && !uiLanguage)}><HomeContent key={session?.user.id ?? 'guest'}/></div><LoginModal/></>;
}

function HomeContent() {
  const { session, setShowLogin, signOut, showLogin, request, uiLanguage, saveUiLanguage } = useAuth();
  const personalPreferencesRef = useRef<Record<string, number>>({});
  const [landmarkOnboardingRequired, setLandmarkOnboardingRequired] = useState(false);
  const [landmarkOnboardingChecked, setLandmarkOnboardingChecked] = useState(false);
  const [landmarkFeedback, setLandmarkFeedback] = useState<{ feedbackId: string; landmarkIds: string[] } | null>(null);
  const [landmarkFeedbackSaving, setLandmarkFeedbackSaving] = useState(false);
  const [landmarkFeedbackError, setLandmarkFeedbackError] = useState('');

  // Keep the existing SQLite-backed agent session separate when accounts switch.
  const agentSessionKey = session ? `bolchaal-session:${session.user.id}` : 'bolchaal-session';
  const currentLanguage: UiLanguage = uiLanguage ?? 'English';
  const [languageOptions, setLanguageOptions] = useState<LanguageOption[]>(FALLBACK_LANGUAGES);
  const [languageEditing, setLanguageEditing] = useState(false);
  const [panePreview, setPanePreview] = useState<PanePreview | null>(null);
  const [speechInputLanguage, setSpeechInputLanguage] = useState<'auto'|'en'|'hi'|'kn'>('auto');
  const [detectedSpeechLanguage, setDetectedSpeechLanguage] = useState<string | null>(null);
  const [serverTtsEnabled, setServerTtsEnabled] = useState(false);
  const [backendReady, setBackendReady] = useState(false);
  const [agentReady, setAgentReady] = useState(false);
  const [startupAttempts, setStartupAttempts] = useState(0);
  const servicesReady = backendReady && agentReady;
  useEffect(() => {
    let active = true;
    personalPreferencesRef.current = {};
    setLandmarkOnboardingRequired(false);
    setLandmarkOnboardingChecked(!session);
    if (!session) return () => { active = false; };
    setLandmarkOnboardingChecked(false);

    // Resolve landmark setup before allowing the first-visit guide to start.
    // Otherwise both dialogs can appear together while this request is pending.
    void request('/api/landmark-preferences').then(async response => {
      if (!response.ok) {
        if (active) {
          setLandmarkOnboardingRequired(true);
          setLandmarkOnboardingChecked(true);
        }
        return;
      }
      const payload = await response.json();
      if (active) {
        if (payload?.personalPreferences && typeof payload.personalPreferences === 'object') {
          personalPreferencesRef.current = payload.personalPreferences as Record<string, number>;
        }
        // Familiar landmark IDs are the only signal that names were matched;
        // no separate onboarding-completion state is persisted.
        setLandmarkOnboardingRequired(
          !Array.isArray(payload?.familiarLandmarkIds) || payload.familiarLandmarkIds.length === 0
        );
        setLandmarkOnboardingChecked(true);
      }
    }).catch(() => {
      if (active) {
        setLandmarkOnboardingRequired(true);
        setLandmarkOnboardingChecked(true);
      }
    });
    return () => { active = false; };
  }, [session?.user.id, request]);
  const startupMessage = servicesReady
    ? uiText(currentLanguage, 'Navigation services are ready.')
    : backendReady
      ? uiText(currentLanguage, 'Starting the AI navigation assistant…')
      : agentReady
        ? uiText(currentLanguage, 'Connecting to the navigation backend…')
        : uiText(currentLanguage, 'Waking up navigation services…');
  const [changingTravelMode, setChangingTravelMode] = useState(false);
  const travelModeChanging = useRef(false);
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mapSearchPending, setMapSearchPending] = useState<'request' | 'route' | 'landmarks' | null>(null);
  const [simulationRoutePending, setSimulationRoutePending] = useState(false);
  const [status, setStatus] = useState(uiText(currentLanguage, 'Tap the microphone and tell me where you want to go.'));
  useEffect(() => {
    setStatus(uiText(currentLanguage, 'Tap the microphone and tell me where you want to go.'));
    setError('');
  }, [currentLanguage]);
  const [transcript, setTranscript] = useState('');
  const [start, setStart] = useState<Coordinates | null>(null);
  const [simulatedArrival, setSimulatedArrival] = useState<Coordinates | null>(null);
  // A new object for every click, even if the coordinates are unchanged.
  const [locationFocus, setLocationFocus] = useState<Coordinates | null>(null);
  const lastNavigationFix = useRef<NonNullable<NavigationEvent['location']> | null>(null);
  const completedJourney = useRef<{position: Coordinates | null; simulation: boolean} | null>(null);
  const completionKey = agentSessionKey + ':pending-completion';
  const [demoLocation, setDemoLocation] = useState(false);
  const [tourReplay, setTourReplay] = useState(0);
  const [destination, setDestination] = useState<Destination | null>(null);
  const [route, setRoute] = useState<RouteResult | null>(null);
  const [routePreview, setRoutePreview] = useState<RoutePreview | null>(null);
  const [animatedRouteId, setAnimatedRouteId] = useState<string | null>(null);
  const mapRoute = routePreview?.route ?? route;
  const mapDestination = routePreview?.destination ?? destination;
  const travelMode: TravelMode = route?.travelMode ?? 'car';
  const liveAvatar: Exclude<NavigationAvatar, 'sports-car'> = travelMode === 'walking' ? 'pedestrian' : travelMode === 'cycling' ? 'cyclist' : 'car';
  const [spoken, setSpoken] = useState(false);
  const [error, setError] = useState('');
  const [choices, setChoices] = useState<AgentResponse['choices']>([]);
  const [choiceSetId, setChoiceSetId] = useState<string | null>(null);
  const [needsLocation, setNeedsLocation] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [mobileDetails, setMobileDetails] = useState(false);
  const [mobilePanelExpanded, setMobilePanelExpanded] = useState(false);
  const panelGestureStart = useRef<number | null>(null);
  const panelGestureHandled = useRef(false);
  const revealMobilePanel = useCallback(() => setMobilePanelExpanded(true), []);
  // A new destination starts in the mobile trip dock, with the map still visible.
  // Changing travel mode for the same destination should not close its details.
  const completedDestinationId = route ? destination?.id : undefined;
  useEffect(() => { if (completedDestinationId) setMobilePanelExpanded(false); }, [completedDestinationId]);
  useEffect(() => { if (error) setMobilePanelExpanded(true); }, [error]);
  const [promptRevision, setPromptRevision] = useState(0);
  const [dismissedPrompt, setDismissedPrompt] = useState<number | null>(null);
  const [promptReply, setPromptReply] = useState('');
  const [locationPending, setLocationPending] = useState(false);
  const [locationError, setLocationError] = useState(false);
  const locationRequestPending = useRef(false);
  const automaticLocationRequested = useRef(false);
  const hasFreshLocation = useRef(false);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 1023px)');
    const update = () => setMobile(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  const hasPrompt = needsLocation || choices.length > 0;
  const [retryAvailable, setRetryAvailable] = useState(false);
  const [retryTurn, setRetryTurn] = useState<AgentTurn | null>(null);
  const sending = useRef(false);
  const requestSequence = useRef(0);
  const { phase, mode: navigationMode, enter: enterNavigation, exit: exitNavigation } = useNavigationTransition();
  const [mapReady, setMapReady] = useState(false);
  const arrivalAnnounced = useRef(false);
  const [arrivalConfirmed, setArrivalConfirmed] = useState(false);
  const [rerouteStatus, setRerouteStatus] = useState<'off_route' | 'reroute_failed' | null>(null);
  const rerouteStatusRef = useRef<typeof rerouteStatus>(null);
  const journeyReachedIds = useRef<string[]>([]);
  const activeRouteRef = useRef(route); activeRouteRef.current = route;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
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
  const lastAgentFailure = useRef('');
  const pendingNavigationLocation = useRef<NonNullable<NavigationEvent['location']> | null>(null);
  const navigationPumpRunning = useRef(false);
  const mapPickerRef = useRef<((point: Coordinates) => void) | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const waveformRef = useRef<HTMLDivElement>(null);
  const speechQueue = useRef<SpeechJob[]>([]);
  const routeProgressMeters = useRef(0);
  const playbackMultiplier = useRef(1);
  const speechPlaying = useRef(false);
  const currentSpeech = useRef<SpeechJob | null>(null);
  const activeAudio = useRef<HTMLAudioElement | null>(null);
  const activeAudioUrl = useRef<string | null>(null);
  const failedTtsLanguages = useRef(new Set<string>());
  const speechGeneration = useRef(0);
  const drainSpeech = useRef<() => void>(() => {});

  // Animate the existing microphone stream without re-rendering the UI or
  // recording a second stream. The decorative idle waveform is the fallback.
  useEffect(() => {
    if (!listening || !streamRef.current || !waveformRef.current) return;
    const element = waveformRef.current;
    const bars = Array.from(element.querySelectorAll<HTMLElement>('[data-wave-bar]'));
    let context: AudioContext | undefined;
    let frame = 0;
    let disposed = false;
    try {
      context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = .72;
      const source = context.createMediaStreamSource(streamRef.current);
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const draw = () => {
        if (disposed) return;
        analyser.getByteFrequencyData(data);
        bars.forEach((bar, index) => {
          const band = 2 + (index % 6) * 3;
          const level = (data[band] + data[band + 1]) / 510;
          bar.style.setProperty('--wave-level', String(.35 + level * 1.45));
        });
        frame = requestAnimationFrame(draw);
      };
      void context.resume().catch(() => {});
      draw();
    } catch {
      // Voice recording continues even if Web Audio is unavailable.
    }
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      bars.forEach(bar => bar.style.removeProperty('--wave-level'));
      if (context && context.state !== 'closed') void context.close().catch(() => {});
    };
  }, [listening]);

  const stopSpeaking = useCallback(() => {
    speechQueue.current = [];
    speechPlaying.current = false;
    currentSpeech.current = null;
    speechGeneration.current += 1;
    window.speechSynthesis?.cancel();
    activeAudio.current?.pause();
    activeAudio.current = null;
    if (activeAudioUrl.current) URL.revokeObjectURL(activeAudioUrl.current);
    activeAudioUrl.current = null;
    setSpoken(false);
  }, []);

  useEffect(() => {
    const interruptOnButton = (event: MouseEvent) => {
      const button = event.target instanceof Element && event.target.closest('button, [role="button"]');
      if (button && !button.matches(':disabled, [aria-disabled="true"]')) stopSpeaking();
    };
    document.addEventListener('click', interruptOnButton, true);
    return () => document.removeEventListener('click', interruptOnButton, true);
  }, [stopSpeaking]);

  useEffect(() => () => {
    streamRef.current?.getTracks().forEach(t => t.stop());
    speechQueue.current = [];
    window.speechSynthesis?.cancel();
    activeAudio.current?.pause();
    activeAudio.current = null;
    if (activeAudioUrl.current) URL.revokeObjectURL(activeAudioUrl.current);
    activeAudioUrl.current = null;
  }, []);

  useEffect(() => {
    if (phase === 'home' && mapReady && route && pendingVoiceStart) {
      setPendingVoiceStart(false);
      lastNavigationUpdate.current = 0;
      pendingNavigationLocation.current = null;
      enterNavigation(demoLocation ? 'simulation' : 'gps');
    }
  }, [phase, mapReady, route, pendingVoiceStart, enterNavigation, demoLocation]);
  useEffect(() => {
    if (phase === 'home') return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [phase === 'home']);

  drainSpeech.current = () => {
    if (speechPlaying.current || (!serverTtsEnabled && !('speechSynthesis' in window))) return;
    speechQueue.current = speechQueue.current.filter(job => job.deadline == null || routeProgressMeters.current < job.deadline);
    const job = speechQueue.current.shift();
    if (!job) { setSpoken(false); return; }
    speechPlaying.current = true;
    currentSpeech.current = job;
    setSpoken(true);
    const generation = speechGeneration.current;
    const finished = () => {
      if (generation !== speechGeneration.current) return;
      speechPlaying.current = false;
      currentSpeech.current = null;
      job.onComplete?.();
      window.setTimeout(() => drainSpeech.current(), 180);
    };
    const playBrowserVoice = () => {
      if (generation !== speechGeneration.current) return;
      if (!('speechSynthesis' in window)) { finished(); return; }
      const utterance = new SpeechSynthesisUtterance(job.text);
      utterance.lang = job.locale;
      utterance.rate = 0.92;
      const voices = window.speechSynthesis.getVoices();
      const match = voices.find(v => v.lang.toLowerCase() === job.locale.toLowerCase())
        || voices.find(v => v.lang.toLowerCase().startsWith(job.locale.slice(0, 2)));
      if (match) utterance.voice = match;
      utterance.onend = finished;
      utterance.onerror = finished;
      window.speechSynthesis.speak(utterance);
    };

    if (!serverTtsEnabled || failedTtsLanguages.current.has(job.languageCode)) {
      playBrowserVoice();
      return;
    }

    let browserFallbackStarted = false;
    const browserFallback = () => {
      if (browserFallbackStarted || generation !== speechGeneration.current) return;
      browserFallbackStarted = true;
      activeAudio.current = null;
      if (activeAudioUrl.current) URL.revokeObjectURL(activeAudioUrl.current);
      activeAudioUrl.current = null;
      failedTtsLanguages.current.add(job.languageCode);
      playBrowserVoice();
    };
    void fetch('/api/synthesize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: job.text, language: job.languageCode, gender: 'female', speed: 0.92 }),
    })
      .then(response => {
        if (!response.ok) throw new Error('Server speech synthesis failed');
        return response.blob();
      })
      .then(blob => {
        if (generation !== speechGeneration.current) return;
        const audioUrl = URL.createObjectURL(blob);
        activeAudioUrl.current = audioUrl;
        const audio = new Audio(audioUrl);
        activeAudio.current = audio;
        audio.onended = () => {
          activeAudio.current = null;
          if (activeAudioUrl.current === audioUrl) {
            URL.revokeObjectURL(audioUrl);
            activeAudioUrl.current = null;
          }
          finished();
        };
        audio.onerror = browserFallback;
        void audio.play().catch(browserFallback);
      })
      .catch(browserFallback);
  };

  const speak = useCallback((text: string, replyLanguage = currentLanguage, speechSegments?: string[], priority: SpeechPriority = 'conversation', deadline?: number | null, onComplete?: () => void) => {
    if (!serverTtsEnabled && !('speechSynthesis' in window)) { setStatus(uiText(currentLanguage, 'Speech playback is not supported in this browser.')); onComplete?.(); return; }
    const segments = speechSegments?.filter(Boolean).length ? speechSegments.filter(Boolean) : [text];
    if (deadline != null) speechQueue.current = speechQueue.current.filter(job => job.deadline !== deadline);
    const selectedSpeechLanguage = languageOptions.find(item => item.value === replyLanguage);
    const speechLocale = selectedSpeechLanguage?.locale ?? 'en-IN';
    const languageCode = selectedSpeechLanguage?.code ?? 'en';
    const jobs = segments.map((segment, index) => ({ text: segment, locale: speechLocale, languageCode, priority, deadline, onComplete: index === segments.length - 1 ? onComplete : undefined }));
    const urgent = priority === 'turn' || priority === 'critical';
    const currentIsLowerPriority = currentSpeech.current && !['turn', 'critical'].includes(currentSpeech.current.priority);
    if (urgent) {
      // A turn that plays after the junction is useless. Drop queued landmark
      // cues and preempt lower-priority speech, while never interrupting a turn.
      speechQueue.current = speechQueue.current.filter(job => job.priority !== 'landmark');
      if (currentIsLowerPriority) {
        speechGeneration.current += 1;
        speechPlaying.current = false;
        currentSpeech.current = null;
        window.speechSynthesis?.cancel();
        activeAudio.current?.pause();
        activeAudio.current = null;
        if (activeAudioUrl.current) URL.revokeObjectURL(activeAudioUrl.current);
        activeAudioUrl.current = null;
      }
    }
    const ranks: Record<SpeechPriority, number> = { critical: 0, turn: 1, landmark: 2, navigation: 3, conversation: 4 };
    speechQueue.current.push(...jobs);
    speechQueue.current.sort((left, right) => ranks[left.priority] - ranks[right.priority]);
    drainSpeech.current();
  }, [currentLanguage, languageOptions, serverTtsEnabled]);

  const getLocation = useCallback((updateOrigin = true): Promise<Coordinates> => new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      clientError('geolocation_unsupported');
      if (sessionStorage.getItem('bolchaal-demo-location') !== 'true') setLocationError(true);
      reject(new Error('Geolocation is not supported by this browser.'));
      return;
    }
    clientLog('geolocation_started');
    navigator.geolocation.getCurrentPosition(
      p => {
        const coords = { latitude: p.coords.latitude, longitude: p.coords.longitude };
        clientLog('geolocation_completed', { accuracyMeters: Math.round(p.coords.accuracy) });
        if (updateOrigin && sessionStorage.getItem('bolchaal-demo-location') !== 'true') {
          hasFreshLocation.current = true;
          setStart(coords);
          setDemoLocation(false);
          setLocationError(false);
          sessionStorage.removeItem('bolchaal-demo-location');
        }
        resolve(coords);
      },
      e => {
        if (sessionStorage.getItem('bolchaal-demo-location') !== 'true') setLocationError(true);
        clientError('geolocation_failed', { code: e.code });
        reject(new Error(e.code === 1
          ? 'Please allow location access to start navigation.'
          : 'Could not get your location. Try again in an open area.'));
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 }
    );
  }), []);

  // Arrival is a terminal, local UI event, not another queued turn instruction.
  // Announce once per journey, even if the agent is unavailable or responds late.
  const announceArrival = useCallback((replyLanguage = currentLanguage) => {
    if (arrivalAnnounced.current || phaseRef.current === 'home' || phaseRef.current === 'exiting') return;
    arrivalAnnounced.current = true;
    setArrivalConfirmed(true);
    pendingNavigationLocation.current = null;
    setPendingVoiceStart(false);
    setError('');
    const message = arrivalMessage(replyLanguage);
    setStatus(message.text);
    // The agent keeps verified checkpoints across all route versions. Local
    // simulation can finish before the final background response arrives.
    const locallyReached = navigationMode === 'simulation' ? (route?.landmarks || [])
      .filter(item => item.distanceAlongRoute <= routeProgressMeters.current + 25)
      .map(item => item.id) : [];
    const reachedLandmarks = [...new Set([...journeyReachedIds.current, ...locallyReached])].slice(0, 30);
    if (session && reachedLandmarks.length) {
      setLandmarkFeedback({ feedbackId: crypto.randomUUID(), landmarkIds: reachedLandmarks });
      setLandmarkFeedbackError('');
    }
    stopSpeaking();
    speak(message.text, message.language, undefined, 'critical');
  }, [currentLanguage, speak, stopSpeaking, route, navigationMode, session?.user.id]);

  const submit = useCallback(async (event: AgentEvent, coordinates?: Coordinates, existing?: AgentTurn, traceId?: string, silentCompletion = false) => {
    if (!servicesReady) {
      setStatus(startupMessage);
      return null;
    }
    if (sending.current) return null;
    if (event.event === 'choice') stopSpeaking();
    const backgroundUpdate = event.event === 'navigation_update' || silentCompletion;
    if (event.event === 'text' && phase === 'home') setSimulatedArrival(null);
    const sequence = ++requestSequence.current;
    sending.current = true;
    if (!backgroundUpdate) {
      setBusy(true); setError('');
      // Text can be a conversation, so do not claim routing began yet.
      if (phase === 'home' && event.event === 'text') setMapSearchPending('request');
      else if (phase === 'home' && ['choice', 'location', 'retry'].includes(event.event)) setMapSearchPending('route');
    }
    const sessionId = sessionStorage.getItem(agentSessionKey) || crypto.randomUUID();
    sessionStorage.setItem(agentSessionKey, sessionId);
    const turn = existing || {
      ...event,
      sessionId,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      turnId: traceId || crypto.randomUUID(),
      language: currentLanguage,
      // STT detects the input; the saved account preference controls replies.
      autoDetectLanguage: false,
      coordinates,
      ...(['text', 'choice', 'location', 'retry', 'travel_mode_change'].includes(event.event)
        ? { personalPreferences: personalPreferencesRef.current } : {}),
    };
    const turnStarted = performance.now();
    clientLog('agent_started', { trace: turn.turnId, event: turn.event, hasLocation: !!turn.coordinates });
    let preview: RoutePreview | null = null;
    const stream = !backgroundUpdate && phase === 'home' && ['text', 'choice', 'location', 'retry'].includes(event.event);
    try {
      if (!backgroundUpdate && event.event !== 'restore' && event.event !== 'navigation_complete' && sessionStorage.getItem(completionKey)) {
        const completed = await requestAgentTurn({event:'navigation_complete', sessionId, turnId:crypto.randomUUID(), language:currentLanguage, coordinates, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone}, false, () => {}, session ? request : fetch);
        if (completed.status !== 'journey_complete') throw new Error('Could not complete the previous journey.');
        sessionStorage.removeItem(completionKey);
      }
      const result = await requestAgentTurn(turn, stream, (stage, incoming) => {
        if (sequence !== requestSequence.current || phaseRef.current !== 'home') return;
        const next = { destination: incoming.destination, route: mergePreviewRoute(preview?.route, incoming.route) };
        preview = next;
        setRoutePreview(next);
        setAnimatedRouteId(next.route.routeId);
        setChoices([]); setChoiceSetId(null); setNeedsLocation(false);
        setMapSearchPending(stage === 'route_calculated' ? 'landmarks' : null);
        console.info('[perf]', { component: 'browser', stage: `stream.${stage}`, trace: turn.turnId, routeId: incoming.route.routeId, elapsed_ms: Math.round(performance.now() - turnStarted), at_ms: Math.round(performance.now()) });
        clientLog(stage, { trace: turn.turnId });
      }, session ? request : fetch);
      if (!backgroundUpdate) console.info('[perf]', { component: 'browser', stage: 'turn.response_received', trace: turn.turnId, routeId: result.route?.routeId, elapsed_ms: Math.round(performance.now() - turnStarted), at_ms: Math.round(performance.now()), status: result.status });
      if (silentCompletion) return result;
      if (sequence !== requestSequence.current) return null;
      if (backgroundUpdate && (travelModeChanging.current || arrivalAnnounced.current || phaseRef.current === 'home' || phaseRef.current === 'exiting')) return result;
      if (event.event === 'restore' && sessionStorage.getItem(completionKey)) {
        // A locally completed journey must never reappear on a reconnect.
        setRoute(null); setDestination(null); setRoutePreview(null);
        return result;
      }
      if (event.event === 'travel_mode_change' && (result.route?.travelMode !== event.travelMode || !['route_ready','navigation_active'].includes(result.status))) {
        const message = result.reply || 'Could not change travel mode. Your previous route is unchanged.';
        setError(message); setStatus(message); return result;
      }
      lastAgentFailure.current = '';
      if (result.journeyReachedLandmarkIds) journeyReachedIds.current = result.journeyReachedLandmarkIds;
      if (backgroundUpdate) {
        const replacement = result.status === 'navigation_active' && result.route &&
          result.route.routeId !== activeRouteRef.current?.routeId ? result.route : null;
        if (replacement) {
          stopSpeaking();
          routeProgressMeters.current = 0;
          activeRouteRef.current = replacement;
          if (navigationMode === 'simulation') pendingNavigationLocation.current = null;
          setRoute(replacement);
        }
        const nextStatus = result.navigationEvent === 'off_route' || result.navigationEvent === 'reroute_failed'
          ? result.navigationEvent : null;
        if (nextStatus && !rerouteStatusRef.current) stopSpeaking();
        if (result.navigationEvent !== 'location_unreliable' || replacement) {
          rerouteStatusRef.current = nextStatus;
          setRerouteStatus(nextStatus);
        }
      }
      setRetryTurn(null); setChoices(result.choices); setChoiceSetId(result.choiceSetId);
      setNeedsLocation(result.needsLocation); setRetryAvailable(result.retryAvailable);
      if (!backgroundUpdate && (result.needsLocation || result.choices.length)) {
        setPromptReply(result.reply);
        setPromptRevision(value => value + 1);
      }
      // A progress response repeats the saved route. Replacing it would make
      // useNavigation recreate and stop the simulation provider every tick.
      if (!backgroundUpdate) {
        setDestination(previous => result.destination ?? (phase !== 'home' || event.event === 'navigation_start' ? previous : null));
        const finalRoute = result.route && preview ? mergePreviewRoute((preview as RoutePreview).route, result.route) : result.route;
        setRoute(previous => finalRoute && previous?.routeId === finalRoute.routeId && !preview && !result.retryAvailable && event.event !== 'retry'
          ? previous : finalRoute ?? (phase !== 'home' || event.event === 'navigation_start' ? previous : null));
        setRoutePreview(null);
        if (result.start && !hasFreshLocation.current && sessionStorage.getItem('bolchaal-demo-location') !== 'true') setStart(result.start);
      }
      if (result.reply && result.status !== 'arrived' && !(arrivalAnnounced.current && result.navigationEvent)) {
        setStatus(result.reply);
        if (event.event !== 'restore') {
          const speechPriority: SpeechPriority =
            result.navigationEvent === 'maneuver_approaching' ? 'turn' :
            result.navigationEvent === 'arrived' || result.navigationEvent === 'off_route' || result.navigationEvent === 'rerouted' || result.navigationEvent === 'reroute_failed' ? 'critical' :
            result.navigationEvent === 'checkpoint_next' || result.navigationEvent === 'checkpoint_approaching' ? 'landmark' :
            event.event === 'navigation_start' ? 'navigation' : 'conversation';
          speak(result.reply, result.language === 'Hindi' ? 'Hindi' : result.language === 'English' ? 'English' : currentLanguage, result.speechSegments, speechPriority, result.landmarkDeadline);
        }
      }
      if (phase === 'home' && result.status === 'navigation_active' && event.event === 'text' && result.route) setPendingVoiceStart(true);
      if (result.status === 'arrived') {
        if (phaseRef.current === 'navigating' || phaseRef.current === 'entering') announceArrival(currentLanguage);
        else if (phaseRef.current === 'home') setStatus(result.reply || uiText(currentLanguage, 'Destination reached'));
      }
      if (event.event === 'text') setTranscript('');
      return result;
    } catch (cause) {
      if (silentCompletion) return null;
      if (sequence !== requestSequence.current || (backgroundUpdate && (travelModeChanging.current || arrivalAnnounced.current || phaseRef.current === 'home' || phaseRef.current === 'exiting'))) return null;
      const message = cause instanceof Error && cause.message.startsWith('API credentials for ')
        ? cause.message : 'The navigation assistant is unavailable. Please check the logs and verify your API keys are configured correctly, then try again.';
      setError(message); setStatus(message);
      if (!backgroundUpdate) setRetryTurn(turn);
      if (!backgroundUpdate || lastAgentFailure.current !== message) {
        speak(message, currentLanguage, undefined, 'critical');
        lastAgentFailure.current = message;
      }
      clientError('agent_failed', { trace: turn.turnId });
      return null;
    } finally {
      sending.current = false;
      if (!backgroundUpdate && sequence === requestSequence.current) {
        setBusy(false);
        setRoutePreview(null);
        setMapSearchPending(null);
      }
    }
  }, [currentLanguage, speak, stopSpeaking, announceArrival, phase, navigationMode, servicesReady, startupMessage, agentSessionKey, completionKey, session, request]);

  useEffect(() => {
    let active = true;
    let retryTimer: number | undefined;
    let attempts = 0;

    const checkServices = async () => {
      attempts += 1;
      if (active) setStartupAttempts(attempts);

      const [backend, agent] = await Promise.all([
        checkServiceHealth('/api/health'),
        checkServiceHealth('/agent-health'),
      ]);
      if (!active) return;

      setBackendReady(backend);
      setAgentReady(agent);
      if (backend && agent) {
        clientLog('services_ready', { attempts });
        return;
      }

      clientLog('services_starting', { attempts, backend, agent });
      retryTimer = window.setTimeout(() => { void checkServices(); }, SERVICE_CHECK_INTERVAL_MS);
    };

    void checkServices();
    return () => {
      active = false;
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
    };
  }, []);

  useEffect(() => {
    if (!servicesReady) return;
    let active = true;
    void fetch('/api/speech/tts-status')
      .then(response => response.ok ? response.json() : null)
      .then(payload => { if (active) setServerTtsEnabled(Boolean(payload?.configured)); })
      .catch(() => { if (active) setServerTtsEnabled(false); });
    return () => { active = false; };
  }, [servicesReady]);

  useEffect(() => {
    if (!servicesReady) return;
    let active = true;
    void fetch('/api/languages')
      .then(response => {
        if (!response.ok) throw new Error('Language catalogue unavailable');
        return response.json();
      })
      .then(payload => {
        if (!active || !Array.isArray(payload.languages)) return;
        const catalogue = (payload.languages as LanguageOption[]).filter(item =>
          ['English', 'Hindi'].includes(item.value) && item.enabled
        );
        setLanguageOptions(catalogue.length ? catalogue : FALLBACK_LANGUAGES);
      })
      .catch(() => clientError('language_catalog_unavailable'));
    return () => { active = false; };
  }, [servicesReady]);

  const restore = useRef(submit);
  restore.current = submit;
  useEffect(() => {
    const demo = sessionStorage.getItem('bolchaal-demo-location') === 'true';
    if (demo) { setDemoLocation(true); setStart(SIDDAPURA_DEMO_LOCATION); }
    if (servicesReady && sessionStorage.getItem(agentSessionKey)) {
      if (sessionStorage.getItem(completionKey)) {
        void restore.current({ event: 'navigation_complete' }, undefined, undefined, undefined, true).then(result => {
          if (result?.status === 'journey_complete') sessionStorage.removeItem(completionKey);
        });
      } else void restore.current({ event: 'restore' }, demo ? SIDDAPURA_DEMO_LOCATION : undefined);
    }
  }, [servicesReady, agentSessionKey, completionKey]);

  // Automatically use the visitor's GPS position as the default start point.
  // A previously selected Siddapura demo location remains an explicit choice.
  useEffect(() => {
    if (automaticLocationRequested.current) return;
    automaticLocationRequested.current = true;

    if (sessionStorage.getItem('bolchaal-demo-location') === 'true') {
      setStatus(uiText(currentLanguage, 'Siddapura demo location is ready. Tell me your destination.'));
      return;
    }

    locationRequestPending.current = true;
    setLocationPending(true);
    setLocationError(false);
    setError('');
    setStatus(uiText(currentLanguage, 'Getting your current location…'));

    void getLocation()
      .then(() => {
        if (sessionStorage.getItem('bolchaal-demo-location') === 'true') return;
        setLocationError(false);
        setError('');
        setStatus(uiText(currentLanguage, 'Your location is ready. Tell me your destination.'));
      })
      .catch(cause => {
        if (sessionStorage.getItem('bolchaal-demo-location') === 'true') return;
        const message = cause instanceof Error ? cause.message : 'Location unavailable.';
        setLocationError(true);
        setError(message);
        setStatus(uiText(currentLanguage, 'Could not set your location automatically. Tap Retry location or use Siddapura demo.'));
      })
      .finally(() => {
        locationRequestPending.current = false;
        setLocationPending(false);
      });
  }, [getLocation]);

  const processAudio = useCallback(async (blob: Blob) => {
    setBusy(true); setError('');
    const voiceTrace = crypto.randomUUID();
    const voiceStarted = performance.now();
    clientLog('audio_processing_started', { bytes: blob.size, mimeType: blob.type || 'unknown' });
    try {
      const form = new FormData();
      const extension = blob.type.includes('mp4') ? 'mp4' : blob.type.includes('ogg') ? 'ogg' : 'webm';
      form.append('audio', blob, 'bolchaal-recording.' + extension);
      form.append('language', speechInputLanguage);
      setDetectedSpeechLanguage(null);
      setStatus(uiText(currentLanguage, 'Understanding your voice…'));
      const sttStarted = performance.now();
      const transcription = await fetch('/api/transcribe', { method: 'POST', headers: { 'X-Request-ID': voiceTrace }, body: form });
      const transcriptionData = await transcription.json();
      console.info('[perf]', { component: 'browser', stage: 'voice.transcription', trace: voiceTrace, duration_ms: Math.round(performance.now() - sttStarted), status: transcription.status });
      clientLog('transcription_response', { status: transcription.status, ok: transcription.ok, transcriptCharacters: String(transcriptionData.text || '').length });
      if (!transcription.ok) throw new Error(transcriptionData.error || uiText(currentLanguage, 'Speech recognition failed.'));
      if (typeof transcriptionData.detectedLanguage === 'string') setDetectedSpeechLanguage(transcriptionData.detectedLanguage);
      const text = String(transcriptionData.text || '').trim();
      if (!text) throw new Error(uiText(currentLanguage, 'I could not hear that clearly. Please try again.'));
      setTranscript(text);
      setStatus(uiText(currentLanguage, 'Sending your request…'));
      const origin = phaseRef.current === 'navigating' ? lastNavigationFix.current : start;
      await submit({ event: 'text', text }, origin ? {latitude:origin.latitude,longitude:origin.longitude} : undefined, undefined, voiceTrace);
    } catch (e) {
      const message = uiMessage(currentLanguage, e instanceof Error ? e.message : 'Something went wrong.');
      clientError('audio_processing_failed', { reason: message });
      setError(message); setStatus(message); speak(message, currentLanguage);
    } finally {
      console.info('[perf]', { component: 'browser', stage: 'voice.processing_total', trace: voiceTrace, duration_ms: Math.round(performance.now() - voiceStarted) });
      clientLog('audio_processing_finished'); setBusy(false);
    }
  }, [start, submit, currentLanguage, speechInputLanguage, speak]);

  const beginRecording = async () => {
    if (!servicesReady) { setStatus(startupMessage); return; }
    if (phaseRef.current === 'home' && locationRequestPending.current) return;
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
      recorder.start(); clientLog('recording_started', { mimeType: recorder.mimeType || 'unknown' }); setListening(true); setStatus(uiText(currentLanguage, 'Listening… Tap stop when you are done speaking.'));
    } catch (e) { clientError('recording_start_failed', { reason: e instanceof Error ? e.name : 'unknown' }); setError(uiText(currentLanguage, 'Microphone permission is required. Please allow microphone access and try again.')); }
  };

  const stopRecording = () => { const recorder = recorderRef.current; if (!recorder || recorder.state === 'inactive') return; clientLog('recording_stop_requested'); recorder.stop(); setListening(false); setStatus(uiText(currentLanguage, 'Processing your voice…')); };

  const resetOriginContext = () => {
    setRoute(null); setRoutePreview(null); setDestination(null); setAnimatedRouteId(null);
    setChoices([]); setChoiceSetId(null); setRetryTurn(null); setRetryAvailable(false);
    setPendingVoiceStart(false); setMapSearchPending(null); stopSpeaking();
    hasFreshLocation.current = true;
    if (!needsLocation) sessionStorage.removeItem(agentSessionKey);
  };

  const requestLocation = async () => {
    if (phaseRef.current !== 'home' || locationRequestPending.current || busy || listening || sending.current || simulationRoutePending || travelModeChanging.current) return;
    setSimulatedArrival(null);
    locationRequestPending.current = true;
    setLocationPending(true);
    try {
      setError('');
      setLocationError(false);
      resetOriginContext();
      setStart(null); setLocationFocus(null);
      setDemoLocation(false);
      sessionStorage.removeItem('bolchaal-demo-location');
      setStatus(uiText(currentLanguage, 'Getting your current location…'));
      const coordinates = await getLocation();
      setLocationFocus({...coordinates});
      if (needsLocation) await submit({ event: 'location' }, coordinates);
      else {
        setStatus(uiText(currentLanguage, 'Your location is ready. Tell me your destination.'));
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Location unavailable.';
      setLocationError(true);
      setError(message);
      setStatus(uiText(currentLanguage, 'Could not get your location. Allow access and retry, or use Siddapura demo.'));
    } finally {
      locationRequestPending.current = false;
      setLocationPending(false);
    }
  };

  const focusMyLocation = async () => {
    if (locationRequestPending.current || busy || listening || sending.current || phaseRef.current !== 'home') return;
    // Preserve the explicitly selected demo or simulated position instead of
    // silently switching the route to the device's real location.
    if (simulatedArrival || demoLocation) {
      const point = simulatedArrival ?? start ?? SIDDAPURA_DEMO_LOCATION;
      setLocationFocus({...point});
      return;
    }
    locationRequestPending.current = true;
    setLocationPending(true);
    try {
      const coordinates = await getLocation(!mapRoute);
      if (phaseRef.current !== 'home') return;
      setLocationError(false);
      setLocationFocus({...coordinates});
    } catch (cause) {
      setLocationError(true);
      setError(cause instanceof Error ? cause.message : 'Location unavailable.');
      // A previously confirmed GPS fix is still useful if refreshing fails.
      if (hasFreshLocation.current && start && phaseRef.current === 'home') setLocationFocus({...start});
    } finally {
      locationRequestPending.current = false;
      setLocationPending(false);
    }
  };

  const useDemoLocation = async () => {
    if (phaseRef.current !== 'home' || locationRequestPending.current || busy || listening || sending.current || simulationRoutePending || travelModeChanging.current) return;
    setSimulatedArrival(null);
    setError(''); setLocationError(false);
    resetOriginContext();
    setDemoLocation(true);
    sessionStorage.setItem('bolchaal-demo-location', 'true');
    setStart(SIDDAPURA_DEMO_LOCATION);
    setLocationFocus({...SIDDAPURA_DEMO_LOCATION});
    if (needsLocation) await submit({ event: 'location' }, SIDDAPURA_DEMO_LOCATION);
    else {
      setStatus(uiText(currentLanguage, 'Siddapura demo location is ready. Tell me where you want to go.'));
    }
  };
  const useExample = (text: string) => { setTranscript(text); document.getElementById('heard-input')?.focus(); };

  const submitLandmarkFeedback = async (helpful: boolean) => {
    if (!landmarkFeedback || landmarkFeedbackSaving) return;
    setLandmarkFeedbackSaving(true);
    setLandmarkFeedbackError('');
    speak(uiText(currentLanguage, 'Saving your landmark feedback.'), currentLanguage);
    try {
      const response = await request('/api/navigation/landmark-feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...landmarkFeedback, helpful }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        throw new Error(payload?.detail || 'Could not save your feedback.');
      }
      for (const id of landmarkFeedback.landmarkIds) {
        const previous = personalPreferencesRef.current[id] || 0;
        const delta = helpful ? 0.08 : -0.08;
        personalPreferencesRef.current[id] = Math.max(-0.15, Math.min(0.20, previous + delta));
      }
      setLandmarkFeedback(null);
      speak(uiText(currentLanguage, helpful
        ? 'Thank you. I will remember that these landmarks were helpful.'
        : 'Thank you. I will use your feedback to improve future landmark choices.'),
        currentLanguage);
    } catch (cause) {
      const message = uiMessage(currentLanguage, cause instanceof Error ? cause.message : 'Could not save your feedback.');
      setLandmarkFeedbackError(message);
      speak(message, currentLanguage);
    } finally {
      setLandmarkFeedbackSaving(false);
    }
  };
  const simulationEnabled = process.env.NODE_ENV !== 'production' || process.env.NEXT_PUBLIC_ENABLE_SIMULATION === 'true';
  const acceptSimulationRoute = (simulationRoute: RouteResult, source: Coordinates, target: Coordinates) => {
    setSimulatedArrival(null);
    setDemoLocation(false); sessionStorage.removeItem('bolchaal-demo-location');
    setStart(source);
    setDestination({ id: 'simulation-destination', name: 'Simulation destination', ...target, source: 'bolchaal' });
    setRoute(simulationRoute);
    setStatus(uiText(currentLanguage, 'Actual OSRM route loaded. Start simulation when ready.'));
  };

  const beginNavigation = async (mode: LocationProviderMode) => {
    if (!servicesReady || locationRequestPending.current || startPending.current || phase !== 'home' || !route || !mapReady || sending.current) return;
    if (demoLocation) mode = 'simulation';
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
          if (travelModeChanging.current) { pendingNavigationLocation.current = null; break; }
          if (sending.current) {
            await new Promise(resolve => window.setTimeout(resolve, 100));
            continue;
          }
          const next = pendingNavigationLocation.current;
          pendingNavigationLocation.current = null;
          if (phaseRef.current !== 'navigating' && phaseRef.current !== 'entering') break;
          if (Date.now() - next.timestamp > 15000) continue;
          const updateIntervalMs = navigationMode === 'simulation'
            ? 1000
            : Number(process.env.NEXT_PUBLIC_NAVIGATION_UPDATE_INTERVAL_MS || 10000);
          await submit({
            event: 'navigation_update', accuracy: next.accuracy,
            speed: next.speed == null ? undefined : next.speed * playbackMultiplier.current,
            updateIntervalSeconds: updateIntervalMs / 1000,
          }, {
            latitude: next.latitude, longitude: next.longitude,
          });
        }
      } finally {
        navigationPumpRunning.current = false;
      }
    })();
  }, [navigationMode, submit]);

  const onNavigationEvent = useCallback((event: NavigationEvent) => {
    if (event.type === 'NAVIGATION_STARTED') {
      journeyReachedIds.current = [];
      rerouteStatusRef.current = null;
      setRerouteStatus(null);
      lastNavigationFix.current = null;
      setSimulatedArrival(null);
      arrivalAnnounced.current = false;
      setArrivalConfirmed(false);
    }
    if (event.location) lastNavigationFix.current = event.location;
    if (event.type === 'DESTINATION_REACHED') announceArrival();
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
    if (travelModeChanging.current || !event.location || (arrivalAnnounced.current && event.type !== 'DESTINATION_REACHED')) return;
    const interval = navigationMode === 'simulation' ? 1000 : Number(process.env.NEXT_PUBLIC_NAVIGATION_UPDATE_INTERVAL_MS || 10000);
    const now = Date.now();
    if (event.type !== 'DESTINATION_REACHED' && now - lastNavigationUpdate.current < interval) return;
    lastNavigationUpdate.current = now;
    queueNavigationUpdate(event.location);
  }, [navigationMode, destination?.id, queueNavigationUpdate, submit, announceArrival]);

  const navigationRoute = navigationMode ? route : null;
  const { state: navState, controls } = useNavigation({ route: navigationRoute, mode: navigationMode ?? undefined, onEvent: onNavigationEvent });
  useEffect(() => {
    if (arrivalConfirmed && phase === 'navigating') controls.arrive();
  }, [arrivalConfirmed, phase, controls.arrive]);
  useEffect(() => {
    if (phase === 'home' || navState.status === 'route_ready') {
      rerouteStatusRef.current = null;
      setRerouteStatus(null);
      arrivalAnnounced.current = false;
      setArrivalConfirmed(false);
    }
  }, [phase, navState.status]);
  routeProgressMeters.current = navState.routeProgress * (navigationRoute?.distanceMeters ?? 0);
  playbackMultiplier.current = navigationMode === 'simulation' ? navState.simulationMultiplier : 1;
  useEffect(() => {
    if (phase === 'navigating' && navigationRoute) controls.start();
    if (phase === 'exiting' && !arrivalAnnounced.current) controls.stop(false);
  }, [phase, navigationRoute, controls.start, controls.stop]);
  const finishArrival = () => {
    if (travelModeChanging.current || !exitNavigation()) return;
    pendingNavigationLocation.current = null;
    const fix = lastNavigationFix.current ?? navState.currentLocation;
    const position = fix ? {latitude:fix.latitude,longitude:fix.longitude} : navigationMode === 'simulation' ? route?.snappedDestination ?? null : null;
    completedJourney.current = {position, simulation:navigationMode === 'simulation'};
    // Keep terminal map and feedback through the exit transition, then remove route.
    if (destination?.id !== 'simulation-destination') {
      sessionStorage.setItem(completionKey, 'true');
      const sequence = requestSequence.current;
      void (async () => {
        while (sending.current) await new Promise(resolve => window.setTimeout(resolve, 100));
        if (requestSequence.current !== sequence) return;
        const origin = navigationMode === 'simulation' ? start : position ?? start;
        const result = await submit({event:'navigation_complete'}, origin ?? undefined, undefined, undefined, true);
        if (result?.status === 'journey_complete') sessionStorage.removeItem(completionKey);
      })();
    }
  };
  useEffect(() => {
    if (phase !== 'home' || !completedJourney.current) return;
    const completed = completedJourney.current;
    completedJourney.current = null;
    if (completed.position) {
      if (completed.simulation) setSimulatedArrival(completed.position);
      else { hasFreshLocation.current = true; setStart(completed.position); }
    }
    setRoute(null); setDestination(null); setRoutePreview(null); setAnimatedRouteId(null);
    setChoices([]); setChoiceSetId(null); setNeedsLocation(false); setRetryAvailable(false); setRetryTurn(null);
    setMapSearchPending(null); setTranscript('');
  }, [phase]);
  useArrivalReturn({
    active: phase === 'navigating' && navState.status === 'arrived' && !changingTravelMode,
    isSpeaking: () => speechPlaying.current || speechQueue.current.length > 0,
    onReturn: finishArrival,
  });
  const endNavigation = () => {
    if (navState.status === 'arrived' || arrivalAnnounced.current) { finishArrival(); return; }
    if (travelModeChanging.current || !exitNavigation()) return;
    const fix = lastNavigationFix.current ?? navState.currentLocation;
    completedJourney.current = {position: navigationMode === 'gps' && fix ? {latitude:fix.latitude,longitude:fix.longitude} : null, simulation:false};
    pendingNavigationLocation.current = null;
    controls.stop();
  };
  const changeTravelMode = async (next: TravelMode) => {
    if (next === travelMode || travelModeChanging.current || !route || !destination || listening || busy || arrivalAnnounced.current) return;
    const navigating = phase === 'navigating';
    if (phase !== 'home' && !navigating) return;
    const origin = navigating ? navState.currentLocation : start ?? route.snappedStart;
    if (!origin) { setError(uiText(currentLanguage, 'Waiting for your current location. Try again.')); return; }
    travelModeChanging.current = true;
    setChangingTravelMode(true);
    pendingNavigationLocation.current = null;
    stopSpeaking();
    setError('');
    setStatus(uiText(currentLanguage, 'Finding a route for your selected travel mode…'));
    try {
      // Let any in-flight progress request finish before changing the agent route.
      while (sending.current) await new Promise(resolve => window.setTimeout(resolve, 100));
      if (phaseRef.current !== phase || arrivalAnnounced.current) return;
      const coordinates = { latitude: origin.latitude, longitude: origin.longitude };
      if (destination.id === 'simulation-destination') {
        const response = await fetch('/api/route', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({start: coordinates, destination: { latitude: destination.latitude, longitude: destination.longitude }, travelMode: next}) });
        if (!response.ok) throw new Error(uiText(currentLanguage, 'Could not calculate the new route.'));
        const result: RouteResult = await response.json();
        if (result.travelMode !== next) throw new Error(uiText(currentLanguage, 'The routing service did not return the selected mode.'));
        setRoute(result); setStart(coordinates); setStatus(uiText(currentLanguage, 'Route updated.'));
      } else {
        const result = await submit({ event: 'travel_mode_change', travelMode: next }, coordinates);
        if (!result || result.route?.travelMode !== next || !['route_ready','navigation_active'].includes(result.status)) {
          setError(uiMessage(currentLanguage, result?.reply || 'Could not change travel mode. Your previous route is unchanged.'));
          return;
        }
      }
      lastNavigationUpdate.current = Date.now();
    } catch {
      setError(uiText(currentLanguage, 'Could not change travel mode. Your previous route is unchanged.'));
      setStatus(uiText(currentLanguage, 'Travel mode change failed.'));
    } finally {
      pendingNavigationLocation.current = null;
      travelModeChanging.current = false;
      setChangingTravelMode(false);
    }
  };
  const chooseLiveAvatar = (avatar: Exclude<NavigationAvatar, 'sports-car'>) => {
    void changeTravelMode(avatar === 'pedestrian' ? 'walking' : avatar === 'cyclist' ? 'cycling' : 'car');
  };
  const previewPose = navigationRoute?.geometry.length && navigationRoute.cumulativeDistances.length === navigationRoute.geometry.length
    ? samplePresentationPose(navigationRoute.geometry, navigationRoute.cumulativeDistances, navState.distanceTravelled) : null;
  const vehicleLocation = navState.currentLocation ?? (previewPose ? { ...previewPose.coordinate, heading: previewPose.heading, speed: 0, accuracy: 0, timestamp: 0 } : null);

  const locationLabel = simulatedArrival ? uiText(currentLanguage, 'Simulated arrival') : demoLocation ? uiText(currentLanguage, 'Siddapura · Demo') : locationPending ? uiText(currentLanguage, 'Locating…') : start ? uiText(currentLanguage, 'My location') : locationError ? uiText(currentLanguage, 'Location unavailable') : uiText(currentLanguage, 'Locating…');

  return <div className="shared-navigation" data-phase={phase}>
  <main className="home-layout min-h-screen" inert={phase !== 'home' || languageEditing || Boolean(panePreview)}>
    <header className="home-header border-b border-emerald-100 bg-white">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <div className="home-brand">
          <span className="home-brand-icon" aria-hidden="true"><AudioLines size={23} strokeWidth={2.25}/></span>
          <div><div className="home-brand-name">BolChaal<span>.</span></div><div className="home-brand-tagline">{uiText(currentLanguage, 'Speak your way there')}</div></div>
        </div>
        <div className="home-header-actions">
          {session ? <AccountChip user={session.user} disabled={busy || listening || phase !== 'home'} onSignOut={() => signOut().catch(() => setError(uiText(currentLanguage, 'Unable to sign out.')))}/> : <button type="button" className="home-console-toggle home-auth-signin" disabled={busy||listening||phase!=='home'} onClick={()=>setShowLogin(true)}>{uiText(currentLanguage, 'Sign in')}</button>}
          <button type="button" className="home-location" title={uiText(currentLanguage,'Recenter map')} aria-label={uiText(currentLanguage,'Recenter map') + ': ' + locationLabel} disabled={busy || listening || locationPending || phase !== 'home'} onClick={()=>void focusMyLocation()}><MapPin size={14} aria-hidden="true"/><span>{locationLabel}</span></button>
          <button type="button" className="home-guide-toggle home-console-toggle" aria-label={uiText(currentLanguage, 'Replay onboarding guide')} title={uiText(currentLanguage, 'Quick guide')} onClick={() => setTourReplay(value => value + 1)}><CircleHelp size={17} aria-hidden="true"/><span>{uiText(currentLanguage, 'Guide')}</span></button>
          {simulationEnabled && <button type="button" data-tour="developer" className="home-console-toggle" aria-label={uiText(currentLanguage, consoleOpen ? 'Close developer console' : 'Open developer console')} aria-expanded={consoleOpen} title={uiText(currentLanguage, consoleOpen ? 'Close developer console' : 'Open developer console')} onClick={() => setConsoleOpen(open => !open)}>
            <Terminal size={17} strokeWidth={1.9} aria-hidden="true"/><span>{uiText(currentLanguage, 'Dev tools')}</span>
          </button>}
        </div>
      </div>
    </header>
    <PrototypeBanner/>
    <div className="home-stage mx-auto grid max-w-7xl gap-5 px-4 py-5 sm:px-6 lg:grid-cols-[380px_1fr] lg:py-8">
      <section ref={homeFloatingPane} id="voice-navigation" aria-label={uiText(currentLanguage, 'Voice navigation and route details')} className="home-floating-pane voice-companion order-2 lg:order-1" data-has-route={Boolean(destination && route)} data-mobile-route-ready={Boolean(!routePreview && destination && route)} data-mobile-recording={listening} data-mobile-panel={mobilePanelExpanded ? 'expanded' : 'collapsed'} data-mobile-attention={Boolean(hasPrompt || busy || error || retryTurn || retryAvailable || spoken)}>
        <button type="button" className="mobile-voice-dock-handle"
          aria-expanded={mobilePanelExpanded} aria-controls="voice-pane-content"
          aria-label={uiText(currentLanguage, mobilePanelExpanded ? 'Collapse voice panel' : 'Expand voice panel')}
          onPointerDown={event => {
            if (!event.isPrimary || event.button !== 0) return;
            panelGestureStart.current = event.clientY;
            panelGestureHandled.current = false;
            event.currentTarget.setPointerCapture?.(event.pointerId);
          }}
          onPointerUp={event => {
            if (panelGestureStart.current === null) return;
            const delta = event.clientY - panelGestureStart.current;
            panelGestureStart.current = null;
            if (Math.abs(delta) >= 28) {
              panelGestureHandled.current = true;
              setMobilePanelExpanded(delta < 0);
            }
          }}
          onPointerCancel={() => { panelGestureStart.current = null; panelGestureHandled.current = false; }}
          onClick={event => {
            if (panelGestureHandled.current && event.detail !== 0) {
              panelGestureHandled.current = false;
              return;
            }
            setMobilePanelExpanded(value => !value);
          }}>
          <span className="mobile-voice-grip" aria-hidden="true"/>
          <span className="mobile-voice-dock-title">{uiText(currentLanguage, mobilePanelExpanded ? 'Show more map' : destination && route ? 'Route details' : 'Voice & settings')}</span>
          <ChevronDown size={16} aria-hidden="true"/>
        </button>
        <div id="voice-pane-content" className="voice-pane-body">
          <div data-tour="speak">
          <div className="voice-pane-header">
            <div className="voice-pane-identity">
              <span className="voice-pane-icon"><AudioLines size={19} strokeWidth={2.1} aria-hidden="true"/></span>
              <div><strong>{uiText(currentLanguage, 'Voice companion')}</strong><small>{uiText(currentLanguage, 'Powered by BolChaal')}</small></div>
            </div>
            <LanguageMenu uiLanguage={currentLanguage} inputLanguage={speechInputLanguage} detectedLanguage={detectedSpeechLanguage} disabled={busy || listening} onInputLanguageChange={value=>{setSpeechInputLanguage(value);setDetectedSpeechLanguage(null);}} onOpen={()=>{stopSpeaking();setLanguageEditing(true);}}/>
          </div>

          <div className="voice-intro">
            <h1>{uiText(currentLanguage, destination && route ? 'Ready to go?' : 'Where to next?')}</h1>
            <p>{uiText(currentLanguage, destination && route ? 'Change your destination anytime.' : 'Just say where you want to go.')}</p>
          </div>
          <div className="service-readiness" data-ready={servicesReady} role="status" aria-live="polite">
            <span className="service-readiness-dot" aria-hidden="true"/>
            <div className="service-readiness-copy">
              <strong>{startupMessage}</strong>
              {!servicesReady && <small>{uiText(currentLanguage, startupAttempts > 1 ? "Still starting — we'll keep retrying automatically." : 'The first connection can take up to a minute.')}</small>}
            </div>
          </div>
          <div className="voice-hero" data-state={listening ? 'listening' : busy || !servicesReady ? 'processing' : 'idle'}>
            <div ref={waveformRef} className="voice-orb-row">
              <div className="voice-wave" aria-hidden="true">{[12, 23, 16, 32, 21, 13].map((height, i) => <i key={i} data-wave-bar style={{ height, animationDelay: `${i * 95}ms` }}/>)}</div>
              <button type="button" onClick={listening ? stopRecording : beginRecording} disabled={busy || locationPending || !servicesReady} aria-label={uiText(currentLanguage, listening ? 'Stop recording' : !servicesReady ? 'Navigation services are starting' : 'Start recording')} aria-pressed={listening} className="voice-orb">
                {listening ? <Pause size={30} aria-hidden="true"/> : <Mic size={30} aria-hidden="true"/>}
              </button>
              <div className="voice-wave" aria-hidden="true">{[13, 21, 32, 16, 23, 12].map((height, i) => <i key={i} data-wave-bar style={{ height, animationDelay: `${(5-i) * 95}ms` }}/>)}</div>
            </div>
            <div className="voice-hero-label" aria-live="polite">{uiText(currentLanguage, listening ? 'Listening · tap to stop' : busy ? 'Understanding your request…' : !servicesReady ? 'Connecting to navigation services…' : 'Tap to speak')}</div>
            <p className="voice-hero-example">“{currentLanguage === 'Hindi' ? 'मुझे Brookfield Mall ले चलो' : DEMO_DESTINATION_EXAMPLE}”</p>
          </div>

          </div>
          <form data-tour="type" className="voice-composer" onSubmit={event => { event.preventDefault(); const text = transcript.trim(); if (text && servicesReady && !busy && !listening && !locationRequestPending.current) void submit({ event: 'text', text }, start ?? undefined); }}>
            <Keyboard size={17} aria-hidden="true"/>
            <input id="heard-input" aria-label={uiText(currentLanguage, 'Heard transcript or typed request')} value={transcript} maxLength={1000} onChange={event => setTranscript(event.target.value)} disabled={!servicesReady} placeholder={uiText(currentLanguage, servicesReady ? 'Or type a destination…' : 'Connecting to navigation services…')}/>
            <button type="submit" aria-label={uiText(currentLanguage, 'Send request')} title={uiText(currentLanguage, 'Send request')} disabled={!servicesReady || busy || listening || locationPending || !transcript.trim()}><ArrowUp size={18} aria-hidden="true"/></button>
          </form>
          <div data-tour="location">
          <LocationModePicker demo={demoLocation} pending={locationPending} unavailable={locationError}
            language={currentLanguage} disabled={busy || listening || phase !== 'home' || changingTravelMode || simulationRoutePending}
            onLive={() => void requestLocation()} onDemo={() => void useDemoLocation()}/>
          <div className="voice-quick-actions">
            <button type="button" onClick={stopSpeaking}><Volume2 size={16} aria-hidden="true"/>{uiText(currentLanguage, spoken ? 'Stop speaking' : 'Stop audio')}</button>
          </div>
          </div>
          <button type="button" className="mobile-assistant-summary" aria-expanded={hasPrompt ? dismissedPrompt !== promptRevision : mobileDetails || Boolean(error || retryTurn || retryAvailable)} aria-controls={hasPrompt ? 'mobile-agent-sheet' : 'assistant-details'} onClick={() => hasPrompt ? setDismissedPrompt(null) : setMobileDetails(value => !value)}>
            <Sparkles size={16} aria-hidden="true"/><span><strong>{uiText(currentLanguage, hasPrompt ? (needsLocation ? 'Location needed' : 'Choose a destination') : busy ? 'Working on it…' : spoken ? 'Speaking…' : 'Assistant')}</strong><small>{hasPrompt ? uiText(currentLanguage, 'Tap to respond') : uiMessage(currentLanguage, status)}</small></span><ChevronDown size={16} aria-hidden="true"/>
          </button>
          <div id="assistant-details" className="voice-assistant" data-mobile-expanded={mobileDetails || Boolean(error || retryTurn || retryAvailable)}>
            <Sparkles size={17} className="voice-assistant-icon" aria-hidden="true"/>
            <div className="voice-assistant-content">
              <div className="voice-assistant-label">{uiText(currentLanguage, 'YOUR ASSISTANT')} {spoken && <span className="voice-speaking">{uiText(currentLanguage, 'Speaking')}</span>}</div>
              <p aria-live="polite">{uiMessage(currentLanguage, status)}</p>
              {choices.length > 0 && <ol className="voice-choices">{choices.map((choice, index) => <li key={choice.id}><button disabled={busy || listening || locationPending} onClick={() => void submit({ event: 'choice', candidateId: choice.id, choiceSetId: choiceSetId ?? undefined }, start ?? undefined)}><span>{formatUiNumber(index + 1, currentLanguage)}. {choice.displayName ?? choice.name}</span>{choice.nearby?.length ? <small>{uiText(currentLanguage, 'Near')} {choice.nearby.map(item => item.displayName ?? item.name).join(', ')}</small> : null}</button></li>)}</ol>}
              {(retryTurn || retryAvailable) && <button type="button" className="voice-retry" disabled={busy || listening || locationPending} onClick={() => retryTurn ? void submit(retryTurn, undefined, retryTurn) : void submit({ event: 'retry' })}>{uiText(currentLanguage, 'Retry request')}</button>}
              {error && <p role="alert" className="voice-error">{uiMessage(currentLanguage, error)}</p>}
            </div>
          </div>

          {!routePreview && destination && route && <section className="voice-route-card" key={route.routeId} aria-label={uiText(currentLanguage, 'Route summary')}>
            <div className="voice-route-heading">
              <div><p>{uiText(currentLanguage, 'YOUR DESTINATION')}</p><h2>{destination.displayName ?? destination.name}</h2></div>
              <span className="voice-destination-icon"><MapPin size={21} aria-hidden="true"/></span>
            </div>
            <div className="voice-route-metrics">
              <strong>{formatUiNumber(Math.max(1, Math.round(route.durationSeconds / 60)), currentLanguage)}<small> {currentLanguage === 'Hindi' ? 'मिनट' : 'min'}</small></strong>
              <div><b>{formatDistance(route.distanceMeters, currentLanguage)}</b><span>{uiText(currentLanguage, 'Estimated journey')}</span><span className="mobile-route-mode">{uiText(currentLanguage, travelMode === 'walking' ? 'Walk' : travelMode === 'cycling' ? 'Cycle' : 'Car')}</span></div>
            </div>
            <div className="travel-mode-picker" role="group" aria-label={uiText(currentLanguage, 'Travel mode')}>{([{id:"car",label:"Car",Icon:CarFront},{id:"walking",label:"Walk",Icon:Footprints},{id:"cycling",label:"Cycle",Icon:Bike}] as const).map(({id,label,Icon}) => <button key={id} type="button" aria-pressed={travelMode === id} disabled={!servicesReady || busy || listening || changingTravelMode} onClick={() => void changeTravelMode(id)}><Icon size={17}/>{uiText(currentLanguage, label)}</button>)}</div>
            {changingTravelMode && <p role="status" className="travel-mode-status" >{uiText(currentLanguage, 'Calculating route…')}</p>}
            <div data-tour="start">
            <button type="button" disabled={!servicesReady || busy || listening || changingTravelMode || !mapReady || phase !== 'home'} onClick={() => { void beginNavigation(demoLocation ? 'simulation' : 'gps'); }} className="voice-start"><Navigation size={17} aria-hidden="true"/>{uiText(currentLanguage, demoLocation ? 'Start demo journey' : 'Start navigation')}<ArrowUp size={17} className="voice-start-arrow" aria-hidden="true"/></button>
            {simulationEnabled && !demoLocation && <button type="button" disabled={!servicesReady || busy || listening || changingTravelMode || !mapReady || phase !== 'home'} onClick={() => { void beginNavigation('simulation'); }} className="voice-simulate"><PlayCircle size={16} aria-hidden="true"/ >{uiText(currentLanguage, 'Simulate journey')}</button>}
            </div>
            <div data-tour="landmarks">
            {route.landmarks.length > 0 && <details className="voice-landmarks">
              <summary><Route size={16} aria-hidden="true"/><span>{uiText(currentLanguage, 'Route landmarks')}</span><span className="voice-landmark-count">{formatUiNumber(route.landmarks.length, currentLanguage)}</span><ChevronDown size={15} className="voice-landmark-chevron" aria-hidden="true"/></summary>
              <ol>{route.landmarks.map((l, i) => <li key={`${l.name}-${i}`}><span>{formatUiNumber(i + 1, currentLanguage)}</span>{l.displayName ?? l.name}</li>)}</ol>
            </details>}
            {route.landmarks.length === 0 && <p className="voice-route-attribution" >{uiText(currentLanguage, 'No reference landmarks available for this route.')}</p>}
            <p className="voice-route-attribution">{route.attribution}</p>
            </div>
          </section>}
        </div>
      </section>
      <section className="home-map-shell order-1 min-h-[380px] lg:order-2 lg:min-h-[650px]"><div ref={homeMapSlot} className="home-map-slot h-[52vh] min-h-[380px] overflow-hidden rounded-3xl bg-slate-200 shadow-sm ring-1 ring-slate-200 lg:h-[calc(100vh-150px)]" aria-hidden="true"/><p className="mt-2 px-1 text-xs text-slate-500">{uiText(currentLanguage, 'Map tiles by OpenFreeMap. Map data © OpenStreetMap contributors. Prototype routing via OSRM.')}</p></section>
    </div>
    <footer className="mx-auto max-w-7xl px-4 pb-6 text-center text-xs text-slate-400 sm:px-6">{uiText(currentLanguage, 'BolChaal is an experimental prototype. Always verify directions and surroundings while travelling.')}</footer>
    {simulationEnabled && <DeveloperConsole open={consoleOpen} onOpenChange={setConsoleOpen}
          previewDisabled={busy || listening || languageEditing || showLogin || Boolean(landmarkFeedback) || (Boolean(session) && (!uiLanguage || !landmarkOnboardingChecked || landmarkOnboardingRequired))}
          onPreviewPane={pane => { stopSpeaking(); setPanePreview(pane); }}
          onRoute={acceptSimulationRoute}
          onRoutePendingChange={setSimulationRoutePending}
          mapToolsRef={setHomeDeveloperDock}
          registerMapPicker={handler => {
            mapPickerRef.current = handler;
            setStatus(uiText(currentLanguage, handler ? 'Click the map to set that simulation coordinate.' : 'Simulation coordinate selected.'));
          }}
        />}
  </main>
  <div className="shared-map-host" inert={languageEditing || Boolean(panePreview)} style={bounds ? { ...bounds, visibility: 'visible' } : { visibility: 'hidden' }}>
    <MapView locationFocus={locationFocus} start={mapRoute?.snappedStart ?? (phase === 'home' ? simulatedArrival ?? start : start)} destination={mapRoute?.snappedDestination ?? mapDestination}
      geometry={mapRoute?.geometry ?? EMPTY_GEOMETRY} cumulativeDistances={mapRoute?.cumulativeDistances} landmarks={mapRoute?.landmarks} landmarkDiagnostics={mapRoute?.landmarkDiagnostics}
      revealRouteId={phase === 'home' && mapRoute?.routeId === animatedRouteId ? animatedRouteId ?? undefined : undefined}
      avatar={navigationMode === 'simulation' ? simulationAvatar(navState.currentSpeed ?? (travelMode === 'walking' ? 1.389 : travelMode === 'cycling' ? 4.167 : 8.333)) : navigationMode === 'gps' ? liveAvatar : 'car'}
      routeSearch={changingTravelMode ? 'route' : phase === 'home' ? simulationRoutePending ? 'route' : mapSearchPending : null}
      routeSearchOrigin={start}
      phase={phase} navigating={phase !== 'home'} navigationStatus={navState.status} travelledDistance={phase === 'home' ? 0 : navState.distanceTravelled}
      currentLocation={phase === 'home' ? null : vehicleLocation} simulationMultiplier={navState.simulationMultiplier} nextLandmarkId={navState.nextLandmark?.id}
      developerDock={phase === 'home' ? (simulationEnabled ? homeDeveloperDock : null) : navigationDeveloperDock}
      onMapClick={point => { if (phase === 'home') mapPickerRef.current?.(point); }} onReadyChange={setMapReady} getNavigationHeight={getNavigationHeight} getOverviewLeftInset={getOverviewLeftInset}/>
  </div>
  {navigationMode && route && <main className="navigation-page shared-navigation-page" inert={phase !== 'navigating'}>
    <NavigationView rerouteStatus={rerouteStatus} mode={navigationMode} destinationName={destination?.id === 'simulation-destination' ? undefined : destination?.displayName ?? destination?.name} liveAvatar={liveAvatar} onLiveAvatarChange={chooseLiveAvatar} changingTravelMode={changingTravelMode} state={navState} controls={controls} mapSlotRef={navigationMapSlot} developerDockRef={setNavigationDeveloperDock} onClose={endNavigation}
      voice={{ listening, busy, speaking: spoken, error, onToggle: listening ? stopRecording : () => { void beginRecording(); }, onStopSpeaking: stopSpeaking }}
      conversation={{
        value: transcript, busy: busy || listening,
        onChange: setTranscript,
        onSend: () => {
          const text = transcript.trim();
          if (!text || busy || listening) return;
          const location = navState.currentLocation;
          void submit({ event: 'text', text }, location ? { latitude: location.latitude, longitude: location.longitude } : start ?? undefined);
        },
      }}/>
  </main>}
  <MobileChoiceSheet
    open={mobile && phase === 'home' && hasPrompt && dismissedPrompt !== promptRevision}
    needsLocation={needsLocation} choices={choices} reply={promptReply} error={error}
    busy={busy || listening || locationPending} demoSelected={demoLocation}
    onDismiss={() => setDismissedPrompt(promptRevision)}
    onLocation={() => void requestLocation()} onDemo={() => void useDemoLocation()}
    onChoice={candidateId => { if (!locationPending) void submit({ event: 'choice', candidateId, choiceSetId: choiceSetId ?? undefined }, start ?? undefined); }}
  />
  <OnboardingTour onRevealHomePanel={revealMobilePanel} suspended={Boolean(panePreview) || showLogin || (Boolean(session) && (!uiLanguage || !landmarkOnboardingChecked || landmarkOnboardingRequired))} replay={tourReplay} phase={phase} routeReady={Boolean(route && destination && mapReady)} locationReady={Boolean(start)} demoLocation={demoLocation} simulation={navigationMode === 'simulation'} busy={busy || listening || locationPending} developerEnabled={simulationEnabled} developerOpen={consoleOpen} onOpenDeveloper={() => setConsoleOpen(true)} onDemoLocation={() => void useDemoLocation()} onExample={useExample}/>
  {panePreview === 'language' && <LanguageSetup open catalogue={languageOptions} initialLanguage={currentLanguage} onClose={()=>setPanePreview(null)} onSelect={async ()=>{setPanePreview(null);}}/>}
  {panePreview === 'landmarks' && <LandmarkOnboarding open preview language={currentLanguage} request={async ()=>{throw new Error('Preview cannot write preferences');}} speak={(text,_replyLanguage,onComplete)=>speak(text,currentLanguage,undefined,'landmark',undefined,onComplete)} stopSpeaking={stopSpeaking} onClose={()=>{stopSpeaking();setPanePreview(null);}} onComplete={()=>{stopSpeaking();setPanePreview(null);}}/>}
  {panePreview === 'feedback' && <LandmarkFeedback open language={currentLanguage} saving={false} error="" onAnswer={()=>setPanePreview(null)}/>}
  <LanguageSetup open={(Boolean(session) && !uiLanguage) || languageEditing} catalogue={languageOptions} initialLanguage={languageEditing ? currentLanguage : null} onClose={languageEditing ? ()=>setLanguageEditing(false) : undefined} onSelect={async language=>{await saveUiLanguage(language);setLanguageEditing(false);}}/>
  <LandmarkOnboarding
    open={landmarkOnboardingRequired && Boolean(session) && Boolean(uiLanguage)}
    language={currentLanguage}
    request={request}
    stopSpeaking={stopSpeaking}
    speak={(text, _replyLanguage, onComplete) => speak(text, currentLanguage, undefined, 'landmark', undefined, onComplete)}
    onComplete={ids => {
      personalPreferencesRef.current = Object.fromEntries(ids.map(id => [id, 0.15]));
      setLandmarkOnboardingRequired(false);
    }}
  />
  <LandmarkFeedback
    open={Boolean(landmarkFeedback)}
    language={currentLanguage}
    saving={landmarkFeedbackSaving}
    error={landmarkFeedbackError}
    speak={text => speak(text, currentLanguage)}
    onAnswer={answer => {
      if (answer === null) {
        setLandmarkFeedback(null);
      } else void submitLandmarkFeedback(answer);
    }}
  />
  </div>;
}
