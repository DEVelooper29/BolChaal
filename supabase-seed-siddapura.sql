-- Illustrative Siddapura demo data for the unified public.places table.
-- These names and coordinates are placeholders for development/testing, not a
-- verified local survey. Replace them with GPS-verified local data before relying
-- on them for real-world navigation.
--
-- landmark_relevance is a curated navigation-reference weight:
-- 1.0 = highly recognizable; 0.0 = not useful as a spoken reference point.

INSERT INTO public.places (
  name, aliases, category, description, latitude, longitude, landmark_relevance
)
SELECT
  seed.name, seed.aliases, seed.category, seed.description,
  seed.latitude, seed.longitude, seed.landmark_relevance
FROM (
  VALUES
    ('Siddapura Bus Stop',
     ARRAY['Siddharpura Bus Stop', 'Siddapura Bus Stand', 'Siddapura Bus Station']::TEXT[],
     'bus_stop', 'Demo record; replace with verified stop coordinates.',
     12.95600::DOUBLE PRECISION, 77.72720::DOUBLE PRECISION, 1.00::REAL),
    ('Siddapura Main Road Junction',
     ARRAY['Siddapura Junction', 'Siddapura Main Road']::TEXT[],
     'road_junction', 'Demo record; replace with verified junction coordinates.',
     12.95680, 77.72780, 0.96),
    ('Siddapura Community Park',
     ARRAY['Siddapura Park']::TEXT[],
     'park', 'Demo record; replace with verified park entrance.',
     12.95710, 77.72520, 0.91),
    ('Siddapura Market',
     ARRAY['Siddapura Local Market']::TEXT[],
     'market', 'Demo record; replace with verified market entrance.',
     12.95510, 77.72860, 0.90),
    ('Siddapura Government School',
     ARRAY['Siddapura School']::TEXT[],
     'school', 'Demo record; replace with verified school entrance.',
     12.95420, 77.72610, 0.88),
    ('Siddapura Temple',
     ARRAY['Temple in Siddapura']::TEXT[],
     'temple', 'Demo record; replace with verified temple entrance.',
     12.95390, 77.72810, 0.86),
    ('Siddapura Health Centre',
     ARRAY['Siddapura Clinic']::TEXT[],
     'healthcare', 'Demo record; replace with verified health-centre entrance.',
     12.95480, 77.72480, 0.82),
    ('Siddapura Water Tank',
     ARRAY['Siddapura Overhead Water Tank']::TEXT[],
     'utility', 'Demo record; replace with verified public reference point.',
     12.95820, 77.72640, 0.80),
    ('Siddapura Post Office',
     ARRAY['Post Office Siddapura']::TEXT[],
     'post_office', 'Demo record; replace with verified post-office entrance.',
     12.95580, 77.72490, 0.72),
    ('Siddapura Medical Store',
     ARRAY['Siddapura Pharmacy']::TEXT[],
     'pharmacy', 'Demo business record; low reference relevance.',
     12.95540, 77.72790, 0.18),
    ('Siddapura Grocery Store',
     ARRAY['Siddapura Kirana Store']::TEXT[],
     'grocery', 'Demo business record.',
     12.95560, 77.72830, 0.12),
    ('Siddapura Bakery',
     ARRAY['Siddapura Cake Shop']::TEXT[],
     'bakery', 'Demo business record.',
     12.95620, 77.72800, 0.10)
) AS seed(name, aliases, category, description, latitude, longitude, landmark_relevance)
WHERE NOT EXISTS (
  SELECT 1
  FROM public.places AS existing
  WHERE LOWER(existing.name) = LOWER(seed.name)
);
