-- Idempotency ledger for event notifications about a player's own matches
-- (lib/notifications/my-matches.ts). One row = «this recipient was already
-- told about this event version», e.g. `sched:lt:<match>:<starts_at>` or
-- `result:pt:<match>`. The notifier inserts marks with ON CONFLICT DO NOTHING
-- and only enqueues outbox rows for keys it actually inserted, so parallel
-- cron runs and Elo replays can never send the same event twice.

create table if not exists public.notification_marks (
  id            uuid primary key default gen_random_uuid(),
  recipient_id  uuid not null references public.profiles(id) on delete cascade,
  key           text not null check (char_length(key) between 1 and 200),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (recipient_id, key)
);

create index if not exists notification_marks_created_idx
  on public.notification_marks (created_at);

alter table public.notification_marks enable row level security;

drop trigger if exists trg_notification_marks_updated on public.notification_marks;
create trigger trg_notification_marks_updated
  before update on public.notification_marks
  for each row execute function set_updated_at();

-- Written by the service role only; a player may read their own marks.
drop policy if exists notification_marks_own_read on public.notification_marks;
create policy notification_marks_own_read on public.notification_marks
  for select to authenticated using (recipient_id = auth.uid());

grant select on public.notification_marks to authenticated;

comment on table public.notification_marks is
  'Dedup keys of sent «my match» notifications (scheduled / result / Elo).';
