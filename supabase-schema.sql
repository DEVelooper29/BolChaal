-- BolChaal MVP schema: only two tables, no auth/profile tables.
-- Run this in Supabase SQL Editor.
create extension if not exists pgcrypto;

create table if not exists public.landmarks (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  aliases text[] not null default '{}',
  category text,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.places (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  landmark_id uuid references public.landmarks(id) on delete set null,
  landmark_relation text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists landmarks_active_name_idx on public.landmarks (is_active, name);
create index if not exists places_active_name_idx on public.places (is_active, name);

-- Prototype has no user accounts. These policies permit anonymous browser access.
-- Suitable only for a throwaway prototype with non-sensitive, curated place data.
alter table public.landmarks enable row level security;
alter table public.places enable row level security;

drop policy if exists "Public can read active landmarks" on public.landmarks;
create policy "Public can read active landmarks" on public.landmarks
  for select to anon, authenticated using (is_active = true);

drop policy if exists "Public can read active places" on public.places;
create policy "Public can read active places" on public.places
  for select to anon, authenticated using (is_active = true);

-- RLS policies filter rows, but the API roles also need table-level SELECT grants.
grant usage on schema public to anon, authenticated;
grant select on table public.landmarks, public.places to anon, authenticated;

-- No public INSERT/UPDATE/DELETE policies are created. Add a protected admin mechanism
-- before implementing voice-based public business registration.
