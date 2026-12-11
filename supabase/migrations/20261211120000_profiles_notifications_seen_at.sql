-- Read state of the in-app notifications feed (/m/notifications): entries
-- created after this moment are «unread» and light the attention badges.
-- Written by the owner when they open the feed (profiles_self_update RLS).
alter table public.profiles
  add column if not exists notifications_seen_at timestamptz;

comment on column public.profiles.notifications_seen_at is
  'When the user last opened the in-app notifications feed; newer outbox events count as unread.';
