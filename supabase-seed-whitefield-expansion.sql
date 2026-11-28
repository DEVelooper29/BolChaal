-- Add-on destinations for the BolChaal unified public.places table.
-- Run after supabase-seed-siddapura.sql (or after the unified schema/search setup).
-- This file is safe to re-run: existing rows with the same name are skipped.
--
-- Coordinates are approximate public-map/reference points, not a field GPS survey.
-- Verify destination entrances and coordinates before using this data for real navigation.
--
-- Cubbon Park is included as a long-route test destination: published estimates put
-- Whitefield -> Cubbon Park at about 20 km / 30 minutes by car. The actual ETA will
-- vary by start point, route and traffic; BolChaal should calculate ETA dynamically.
--
-- Coordinate references:
-- OpenStreetMap data via Mapcarta:
-- https://mapcarta.com/N5760197754 (Nallurhalli Metro Station)
-- https://mapcarta.com/N1523569750 (Vydehi TTMC bus stop)
-- https://mapcarta.com/W26399624 (International Tech Park)
-- https://mapcarta.com/W124394941 (Park Square Mall)
-- https://mapcarta.com/W41748510 (Brookefield Mall)
-- https://mapcarta.com/N11941186870 (Kadugodi Tree Park Metro Station)
-- https://mapcarta.com/W144989738 (HAL Aerospace Museum)
-- https://mapcarta.com/25731494 (Cubbon Park)
-- Other references:
-- https://www.latlong.net/place/phoenix-marketcity-bengaluru-india-31554.html
-- https://data.opencity.in/dataset/2f539c0d-945e-478d-a25f-98aa73a02625/resource/69f09c61-6cfa-409b-a7e7-fd0704b78e11/download/neeri-bangalore-lakes-report_2020.pdf
-- https://www.distancesfrom.com/in/directions-from-Whitefield-to-Cubbon-Park-Bangalore/DirectionHistory/904750.aspx

INSERT INTO public.places (
  name, aliases, category, description, latitude, longitude, landmark_relevance
)
SELECT
  seed.name, seed.aliases, seed.category, seed.description,
  seed.latitude, seed.longitude, seed.landmark_relevance
FROM (
  VALUES
    ('Nallurhalli Metro Station',
     ARRAY['Nallurhalli Metro', 'Nallurahalli Metro Station', 'Nallurhalli Station']::TEXT[],
     'metro_station', 'Approximate public-map station coordinate; verify the station entrance.',
     12.97664::DOUBLE PRECISION, 77.72489::DOUBLE PRECISION, 1.00::REAL),
    ('Vydehi TTMC',
     ARRAY['Vydehi Bus Station', 'Vydehi Hospital Bus Stop', 'Whitefield TTMC']::TEXT[],
     'bus_terminal', 'Approximate public-map bus-terminal coordinate near Vydehi Hospital.',
     12.97695, 77.72677, 0.92),
    ('International Tech Park Bangalore',
     ARRAY['ITPB', 'ITPL', 'International Tech Park', 'IT Park Whitefield']::TEXT[],
     'tech_park', 'Major Whitefield technology park; approximate public-map coordinate.',
     12.98463, 77.73670, 0.98),
    ('Park Square Mall',
     ARRAY['Park Square', 'Park Square ITPB', 'Park Square Mall Whitefield']::TEXT[],
     'shopping_mall', 'Mall inside the International Tech Park campus; approximate public-map coordinate.',
     12.98699, 77.73642, 0.90),
    ('Brookefield Mall',
     ARRAY['Brookfield Mall', 'Brookefield Shopping Mall']::TEXT[],
     'shopping_mall', 'Approximate public-map coordinate; verify the mall entrance.',
     12.96614, 77.71789, 0.88),
    ('Kadugodi Tree Park Metro Station',
     ARRAY['Kadugodi Tree Park Metro', 'Tree Park Metro Station', 'Kadugodi Metro']::TEXT[],
     'metro_station', 'Namma Metro station; approximate public-map station coordinate.',
     12.98565, 77.74701, 0.98),
    ('Phoenix Marketcity',
     ARRAY['Phoenix Market City', 'Phoenix Mall', 'Phoenix Marketcity Bangalore']::TEXT[],
     'shopping_mall', 'Large Mahadevapura shopping destination; approximate public-map coordinate.',
     12.99585, 77.69635, 0.98),
    ('HAL Heritage Centre and Aerospace Museum',
     ARRAY['HAL Aerospace Museum', 'HAL Museum', 'Aerospace Museum']::TEXT[],
     'museum', 'Aviation museum on HAL Old Airport Road; approximate public-map coordinate.',
     12.95538, 77.68133, 0.98),
    ('Varthur Lake',
     ARRAY['Varthur Kere', 'Varthur Lakeside']::TEXT[],
     'lake', 'Approximate lake reference coordinate, not a verified public entrance.',
     12.95016, 77.74088, 0.86),
    ('Cubbon Park',
     ARRAY['Sri Chamarajendra Park', 'Chamarajendra Park', 'Cubbon Park Bengaluru']::TEXT[],
     'park', 'Long-route benchmark: about 20 km from Whitefield and roughly 30 minutes by car in a published estimate. ETA varies with traffic and start point; approximate park coordinate.',
     12.97417, 77.59342, 1.00)
) AS seed(name, aliases, category, description, latitude, longitude, landmark_relevance)
WHERE NOT EXISTS (
  SELECT 1
  FROM public.places AS existing
  WHERE LOWER(existing.name) = LOWER(seed.name)
);
