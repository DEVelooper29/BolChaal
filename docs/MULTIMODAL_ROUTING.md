# Multimodal OSRM routing

The existing car endpoint remains configurable through OSRM_BASE_URL. Walking and cycling use independent preprocessed OSRM graphs, configurable through OSRM_WALKING_BASE_URL and OSRM_CYCLING_BASE_URL. Defaults are the public FOSSGIS routed-foot/routed-bike endpoints. Do not point them to the same car-only instance.

The route API accepts travelMode: car, walking or cycling (default car), and echoes it in the route result. The agent travel_mode_change event calculates and enriches the new route before replacing the saved route, and resets route-specific checkpoint state. The frontend keeps the old mode if replacement fails. Public routing is for light testing only, requires attribution and a fix-the-map link, and permits one request per second; the backend throttle is per process, not distributed. For production configure dedicated instances.

Deploy backend first, then agent, then frontend. Verify three distinct profiles against the same origin/destination, including a pedestrian shortcut; test switching during live GPS, failure retention, arrival, and route/landmark synchronization. Developer simulation speed controls remain independent of the selected routing profile.
