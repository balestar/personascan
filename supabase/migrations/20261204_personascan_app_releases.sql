create table if not exists public.personascan_app_releases (
  id text primary key,
  platform text not null default 'android',
  version_code integer not null,
  version_name text not null,
  title text not null default 'Authenticator update',
  notes text not null default '',
  download_url text not null,
  force_update boolean not null default false,
  published_at timestamptz not null default now(),
  published_by text not null default 'admin'
);

create index if not exists personascan_app_releases_platform_published_idx
  on public.personascan_app_releases (platform, published_at desc);

alter table public.personascan_app_releases enable row level security;

comment on table public.personascan_app_releases is
  'Admin-published Authenticator APK releases checked by the host app for update notifications.';
