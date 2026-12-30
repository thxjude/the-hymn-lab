-- ============================================================
-- the hymn lab — Supabase PostgreSQL Schema & Security Policies
-- Paste and run this once in your Supabase Dashboard:
-- SQL Editor -> New Query -> Run
-- ============================================================

-- 1. Shared Playlists (public metadata snapshots)
create table if not exists public.shared_playlists (
  id text primary key,
  title text not null check (char_length(title) between 1 and 80),
  description text not null default '' check (char_length(description) <= 240),
  mood text not null check (mood in ('calm','focus','melancholic','nocturne','uplift','devotion','drift')),
  owner_id uuid not null references auth.users(id) on delete cascade,
  owner_name text not null default 'Listener' check (char_length(owner_name) <= 50),
  is_public boolean not null default true,
  ambient_preset jsonb not null default '{"rain":0,"vinyl":0,"wind":0,"thunder":0,"drone":0}'::jsonb,
  tracks jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Hear Together Live Rooms
create table if not exists public.rooms (
  id text primary key check (char_length(id) between 4 and 12),
  name text not null check (char_length(name) between 1 and 80),
  mood text not null check (mood in ('calm','focus','melancholic','nocturne','uplift','devotion','drift')),
  host_id uuid not null references auth.users(id) on delete cascade,
  host_name text not null default 'Host' check (char_length(host_name) <= 50),
  is_live boolean not null default true,
  current_track jsonb,
  is_playing boolean not null default false,
  position_sec double precision not null default 0 check (position_sec >= 0 and position_sec <= 86400),
  anchor_timestamp_ms bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. Room Listeners (Presence)
create table if not exists public.room_listeners (
  room_id text not null references public.rooms(id) on delete cascade,
  uid uuid not null references auth.users(id) on delete cascade,
  display_name text not null default 'Listener' check (char_length(display_name) <= 50),
  joined_at bigint not null,
  primary key (room_id, uid)
);

-- 4. Room Queue (Collaborative Track Queue)
create table if not exists public.room_queue (
  id text primary key,
  room_id text not null references public.rooms(id) on delete cascade,
  added_by uuid not null references auth.users(id) on delete cascade,
  added_by_name text not null default 'Listener' check (char_length(added_by_name) <= 50),
  track jsonb not null,
  added_at_ms bigint not null
);

-- 5. Room Reactions (Ephemeral Floating Reactions)
create table if not exists public.room_reactions (
  id text primary key,
  room_id text not null references public.rooms(id) on delete cascade,
  kind text not null check (kind in ('heart','spark','wave','moon','note')),
  sender_id uuid not null references auth.users(id) on delete cascade,
  sender_name text not null default 'Listener' check (char_length(sender_name) <= 50),
  track_time_sec integer not null default 0 check (track_time_sec >= 0 and track_time_sec <= 86400),
  created_at_ms bigint not null
);

-- Helpful indexes for fast room lookups
create index if not exists idx_rooms_is_live on public.rooms (is_live, updated_at desc);
create index if not exists idx_room_queue_room_added on public.room_queue (room_id, added_at_ms asc);
create index if not exists idx_room_reactions_room_created on public.room_reactions (room_id, created_at_ms desc);
create index if not exists idx_shared_playlists_public on public.shared_playlists (is_public, created_at desc);

-- ============================================================
-- Row-Level Security (RLS)
-- ============================================================
alter table public.shared_playlists enable row level security;
alter table public.rooms enable row level security;
alter table public.room_listeners enable row level security;
alter table public.room_queue enable row level security;
alter table public.room_reactions enable row level security;

-- shared_playlists policies
drop policy if exists "playlists_select_public_or_owner" on public.shared_playlists;
create policy "playlists_select_public_or_owner"
  on public.shared_playlists for select
  using (is_public = true or auth.uid() = owner_id);

drop policy if exists "playlists_insert_owner" on public.shared_playlists;
create policy "playlists_insert_owner"
  on public.shared_playlists for insert
  with check (auth.uid() = owner_id);

drop policy if exists "playlists_update_owner" on public.shared_playlists;
create policy "playlists_update_owner"
  on public.shared_playlists for update
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

drop policy if exists "playlists_delete_owner" on public.shared_playlists;
create policy "playlists_delete_owner"
  on public.shared_playlists for delete
  using (auth.uid() = owner_id);

-- rooms policies
drop policy if exists "rooms_select_live_or_host" on public.rooms;
create policy "rooms_select_live_or_host"
  on public.rooms for select
  using (is_live = true or auth.uid() = host_id);

drop policy if exists "rooms_insert_host" on public.rooms;
create policy "rooms_insert_host"
  on public.rooms for insert
  with check (auth.uid() = host_id);

drop policy if exists "rooms_update_host" on public.rooms;
create policy "rooms_update_host"
  on public.rooms for update
  using (auth.uid() = host_id)
  with check (auth.uid() = host_id);

drop policy if exists "rooms_delete_host" on public.rooms;
create policy "rooms_delete_host"
  on public.rooms for delete
  using (auth.uid() = host_id);

-- room_listeners policies
drop policy if exists "listeners_select_all" on public.room_listeners;
create policy "listeners_select_all"
  on public.room_listeners for select
  using (true);

drop policy if exists "listeners_insert_self" on public.room_listeners;
create policy "listeners_insert_self"
  on public.room_listeners for insert
  with check (auth.uid() = uid);

drop policy if exists "listeners_update_self" on public.room_listeners;
create policy "listeners_update_self"
  on public.room_listeners for update
  using (auth.uid() = uid)
  with check (auth.uid() = uid);

drop policy if exists "listeners_delete_self_or_host" on public.room_listeners;
create policy "listeners_delete_self_or_host"
  on public.room_listeners for delete
  using (
    auth.uid() = uid
    or exists (
      select 1 from public.rooms r
      where r.id = room_listeners.room_id and r.host_id = auth.uid()
    )
  );

-- room_queue policies
drop policy if exists "queue_select_all" on public.room_queue;
create policy "queue_select_all"
  on public.room_queue for select
  using (true);

drop policy if exists "queue_insert_auth" on public.room_queue;
create policy "queue_insert_auth"
  on public.room_queue for insert
  with check (auth.uid() = added_by);

drop policy if exists "queue_delete_owner_or_host" on public.room_queue;
create policy "queue_delete_owner_or_host"
  on public.room_queue for delete
  using (
    auth.uid() = added_by
    or exists (
      select 1 from public.rooms r
      where r.id = room_queue.room_id and r.host_id = auth.uid()
    )
  );

-- room_reactions policies
drop policy if exists "reactions_select_all" on public.room_reactions;
create policy "reactions_select_all"
  on public.room_reactions for select
  using (true);

drop policy if exists "reactions_insert_self" on public.room_reactions;
create policy "reactions_insert_self"
  on public.room_reactions for insert
  with check (auth.uid() = sender_id);

-- Explicit PostgREST role privileges (strictly enforced by RLS above)
grant usage on schema public to anon, authenticated;
grant select on public.shared_playlists, public.rooms, public.room_listeners, public.room_queue, public.room_reactions to anon, authenticated;
grant insert, update, delete on public.shared_playlists, public.rooms, public.room_listeners, public.room_queue to authenticated;
grant insert on public.room_reactions to authenticated;

-- ============================================================
-- Enable Supabase Realtime for live Hear Together rooms
-- ============================================================
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'rooms'
  ) then
    alter publication supabase_realtime add table public.rooms;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'room_listeners'
  ) then
    alter publication supabase_realtime add table public.room_listeners;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'room_queue'
  ) then
    alter publication supabase_realtime add table public.room_queue;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'room_reactions'
  ) then
    alter publication supabase_realtime add table public.room_reactions;
  end if;
end $$;
