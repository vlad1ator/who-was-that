-- Who Was That? Supabase schema.
-- Run once: Supabase dashboard > SQL Editor > New query > paste > Run.
-- Safe to run again after an update: every statement skips what already exists.
-- The app talks to these tables only from the server, with the service role key.
-- Row Level Security is ON with no policies, so the public (anon) key can read nothing.

create extension if not exists pgcrypto;

create table if not exists public.contacts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  name text,
  email text,
  company text,
  role text,
  seniority text,
  building text,
  location text,
  bay_area boolean,
  interests text[] not null default '{}',
  topics text[] not null default '{}',
  category text not null default 'other',
  tier smallint,
  priority smallint,
  priority_reason text,
  next_step_type text not null default 'none',
  next_step_text text,
  next_step_due date,
  event_name text,
  met_at timestamptz not null default now(),
  met_lat double precision,
  met_lng double precision,
  transcript text,
  email_subject text,
  email_body text,
  email_status text not null default 'none',
  email_sent_at timestamptz,
  gmail_message_id text,
  selfie_thumb text,
  selfie_path text,
  private_note text,
  private_summary text
);

create table if not exists public.promises (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.contacts(id) on delete cascade,
  owner text not null check (owner in ('me', 'them')),
  text text not null,
  due_hint text,
  due date,
  status text not null default 'open' check (status in ('open', 'done')),
  created_at timestamptz not null default now(),
  done_at timestamptz
);

create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.contacts(id) on delete cascade,
  kind text not null default 'note' check (kind in ('note', 'private')),
  text text not null,
  created_at timestamptz not null default now()
);

create index if not exists contacts_met_at_idx on public.contacts (met_at desc);
create index if not exists promises_contact_idx on public.promises (contact_id);
create index if not exists promises_open_idx on public.promises (status, due);
create index if not exists notes_contact_idx on public.notes (contact_id);

alter table public.contacts enable row level security;
alter table public.promises enable row level security;
alter table public.notes enable row level security;

-- Added Dec 6, 2026: full-size selfies. For a database made before then, this adds the column.
alter table public.contacts add column if not exists selfie_path text;

-- Private Storage bucket for the full-size selfies (about 1200 px JPEG, one per contact).
-- Not public: the server reads and writes with the secret key and hands the phone signed URLs
-- that expire after an hour. Storage has RLS on and no policies here, so the public key can't list
-- or read it. (If you skip this, the server creates the same bucket on the first upload.)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('selfies', 'selfies', false, 3000000, array['image/jpeg'])
on conflict (id) do update set public = false;
