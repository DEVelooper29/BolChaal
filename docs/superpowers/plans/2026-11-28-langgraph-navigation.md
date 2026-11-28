# Implement BolChaal’s LangGraph navigation workflow

## Outcome and execution scope

Build the complete voice and typed navigation journey across three sibling directories. The frontend owns capture, location permission, map and playback. FastAPI owns transcription, place data and route geometry. A separately runnable Python LangGraph service owns the conversation, HTTP tools and directions. Deliver a working integration, migrations, configuration examples, tests and run instructions in this pass. Use real services in the application and deterministic fixtures in tests.

Baseline reviewed at 70c92ac. Before editing, inspect git status, existing tests and current code. Preserve unrelated local edits. Reuse frontend/, backend/, the unified places schema, aliases, landmark_relevance and Siddapura seed. Keep existing public API contracts working during cutover. Add agent/ with its own Python dependencies, application, tests and environment example.

## 1. Implement the navigation backend contracts

Extend backend/app/models.py, routers/navigation.py and services/destinations.py and routing.py. Use the existing JSON coordinate convention {latitude, longitude}, stable place IDs, metres and seconds. Add additive SQL migrations for existing installations and update fresh setup instructions. Verify against the actual Supabase Python client as well as test doubles.

| Agent tool | Backend endpoint | Contract |
|---|---|---|
| search_destination | GET /api/places/search?q=...&locality=...&source=local | Sorted results with id, name, coordinates, address/locality, source and matchScore. Return all candidates needed by the medium band, or the best positive weak candidate. Report the true offered count. Support explicit external discovery through the same tool with source=external. External results carry a null score. |
| get_nearby_landmarks | POST /api/places/nearby-landmarks | Accept candidate IDs in one batch. Return per-ID arrays of up to three distinct active reference places, each with id, name, relevance and distanceMeters. |
| calculate_route | POST /api/routes | Accept start and destination coordinates. Return OSRM driving geometry, attribution, distance, duration and ordered maneuvers with stable step index, location, type, modifier, distance from start and length to next maneuver. Preserve arrival and meaningful short steps. |
| get_route_landmarks | POST /api/routes/landmarks | Accept the calculated route geometry and maneuver references. Return all qualifying reference places in travel order with id, name, relevance, distance from route, distance along route and optional associated maneuver index. Reuse geometry supplied by the caller. |

Implement local search before the existing Python auto-selection stage. Inspect supabase-robust-search.sql for minimum score and row-limit clamps. Introduce a separate scored RPC or paginate to avoid silently truncating candidates. Deduplicate aliases by place ID, exclude inactive places, apply locality where available, use stable score/ID ordering and distinguish a genuine empty result from service failure. Keep unrounded scores for comparisons.

For nearby landmarks use a configurable initial radius of 250 m. Exclude the candidate itself. Reuse the existing prominence/proximity formula (70% relevance, 30% proximity normalized within the radius), then break ties by distance and ID. Prefer a distinguishing landmark when wording the choices. If fewer than three exist, return those available. If none qualify, show the locality or address. Seed a verified ambiguous example with at least one landmark for each candidate, or use a clearly identified test fixture for automated coverage.

For route landmarks reuse point_along_route, the current relevance floor of 0.65 and the 80 m route corridor. Replace the unscoped 500-row scan with spatially bounded retrieval and pagination. Remove the eight-result cap from this tool. Deduplicate and order by projected route progress. Retain OSRM maneuver locations and associate landmarks using route progress and geographic distance together. Use a configurable conservative turn-association tolerance (initially 20 m). On loops or parallel roads, omit uncertain turn associations. Compute spoken leg lengths on a consistent route-distance scale. Factor legacy /api/route through shared functions.

## 2. Implement agent/ and checkpointed graph state

Expose POST /agent/turn. Inputs include sessionId, unique turnId, language, optional coordinates, and a user event containing text, a selected candidate ID, a location update, or a confirmation. Output includes sessionId, turnId, status, reply, language, ordered choices when applicable, and structured destination/route for the map when available. Use explicit statuses for missing input, awaiting selection, route ready, ordinary reply and recoverable failure. Keep the complete route outside the LLM prompt.

Implement four typed asynchronous HTTP tools matching the table. Configure BACKEND_URL, timeouts and typed errors. Use a compiled LangGraph StateGraph with conditional edges and a persistent SQLite checkpointer for the single-instance prototype. Map sessionId to thread_id. Store pending question, pending trip text, language, start, original search query, ordered candidates, confirmed place, route, landmarks and last directions. Persist the state before returning a human-input prompt. Resume the same session on the next event. Serialize overlapping turns within a session and replay completed turn IDs without re-running work. Never resolve a selection against a superseded choice list (include a choice-set ID).

Implement these transitions in order:

1. Validate the event before model calls. A new trip needs nonblank request text and finite, in-range start coordinates. Ask for all missing inputs together. Save supplied values so a location-only reply can continue. A saved-route follow-up or pending choice can reuse session data. Resolve taps, ordinals and explicit yes/no against pending state in code first.
2. Interpret free text when needed. Extract intent, destination wording and locality. Ask for missing destination detail before searching. Support new trip, change destination, repeat, distance, clarification and cancellation. Handle absence of a saved route with a useful prompt.
3. Search once for a new or revised query. Apply these rules in graph code using the highest unrounded local score:
   - Above 0.70 select the highest candidate. An exact tie at the top goes to clarification.
   - From 0.40 through 0.70 inclusive, retain all candidates in that band. Fetch their nearby landmarks in one tool call, give the count, and list numbered, identifiable choices. Confirm even a single medium candidate.
   - Below 0.40 offer only the highest plausible result and ask for confirmation. Do not route before acceptance.
   - For zero plausible local candidates, or rejection of the best weak suggestion, preserve external discovery through the same search tool. Present external results explicitly for confirmation. For zero external results, ask for another name or area. On dependency failure, offer retry.
4. Resume clarification by ID, ordinal, yes/no or distinguishing name/landmark. Accept only a unique offered match. Ambiguous replies keep the same choices. A revised destination starts a fresh query. Clear superseded pending state and prevent old routes being shown as the new destination.
5. After selection validate stored coordinates, save the destination and call calculate_route. Save the result before get_route_landmarks. If landmark extraction fails, offer the OSRM directions and allow enrichment retry without recalculating the route. If routing fails, preserve the selection for retry.
6. Build ordered navigation cues, narrate, and return route data. Repeat uses saved directions. Distance uses the original calculated distance and labels it accordingly. A destination change computes a fresh route.

## 3. Implement prompts and grounded directions

Put version-controlled prompts and their output schemas in agent/. Reuse the Groq-first/Ollama fallback behavior of backend/app/services/llm.py without coupling the agent to backend service internals. Keep credentials server-side and configure providers independently. Leave legacy language endpoints available for existing callers.

- Understanding system prompt: interpret only the current navigation request and supplied pending choices. Preserve local names, use the selected language, identify missing information, and return validated structured intent/slots. For candidate selection only emit an offered ID. Let graph code handle scores and API calls.
- Narration system prompt: state the confirmed destination, then give every essential maneuver in order in the selected language. Use provided distances, landmark names and verified turn associations. Describe an unassociated landmark as a passing cue. Include the final approach and arrival. Avoid the old five-step input limit and two-to-four-sentence cap.
- Build canonical cues deterministically before narration. For robust validation, keep mandatory turn, distance and landmark fields in code-rendered localized templates and allow the model to phrase connecting text or choose from validated phrasing variants. Fall back to the templates on timeout, invalid output or missing coverage. Test all supported languages and routes with zero landmarks.

## 4. Connect the frontend

Update frontend/app/page.tsx, types/index.ts, next.config.mjs and map integration. Proxy /agent/* to server-only AGENT_URL. Preserve /api/transcribe to FastAPI. Audio upload goes to Whisper, then the transcript goes to /agent/turn. Typed input enters the same turn handler. Keep microphone, current-location permission, language choice, map, attribution and speech playback. Show an editable transcript/typed input, numbered candidate buttons with nearby landmarks, and a specific action for missing location. Save a session identifier across refresh, keep stable turn IDs on retries, ignore stale responses and stop superseded speech. Replace the browser’s intent/search/route/narrate chain with this turn client.

## 5. Verify and deliver

1. Backend tests: raw score precision, alias deduplication, locality, inactive places, weak matches, more than 20 medium candidates, true empty results versus errors, nearby ranking and self-exclusion, zero/one/three landmarks, route maneuver metadata, more than eight qualifying landmarks, short turns, loops and no second OSRM call.
2. Agent tests: 0.3999, 0.40, 0.70, 0.7001, ties, single medium result, confirmations, rejection and external fallback. Assert zero model/search calls for missing required inputs. Verify typed and spoken follow-ups, session isolation, refresh/resume, duplicate turn IDs, stale choices, destination changes, missing route, provider failure and localized facts.
3. Integration tests: run the real compiled graph, HTTP tool wrappers and backend handlers together with mocked external dependencies. Exercise all four tools in an ambiguous-trip scenario. Prove exactly one batch landmark lookup and one OSRM calculation. Verify posted route geometry is the same one used for extraction and map display.
4. Run both Python test suites, frontend tests, type/build checks and a browser smoke test. Check microphone/location on a trusted HTTPS origin when a phone is available. Verify local and external discovery with configured credentials when available. Document any unverified live integration explicitly.
5. Update README and environment examples with migration order, three service startup commands, URLs, checkpoint storage and test commands. Preserve unrelated working-tree changes. Report files changed, tests run and remaining live verification.

Acceptance journey: a user speaks or types a destination, supplies any missing inputs once, hears the number of plausible matches and their distinguishing landmarks, picks one by voice or tap, sees the route, and hears ordered, distance-aware directions grounded in actual turns. A follow-up reuses the saved trip. Complete all phases in the implementation pass.
