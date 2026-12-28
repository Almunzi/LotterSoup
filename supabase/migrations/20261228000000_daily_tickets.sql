-- One time-limited credential per dispatch. No shared Vercel or Stripe
-- secret is stored in the scheduler, its logs, or the request URL.
begin;
create extension if not exists pg_cron;
create extension if not exists pg_net;

create table public.daily_ticket_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false
);
insert into public.daily_ticket_settings default values;

create table public.daily_ticket_runs (
  delivery_day date not null,
  preview boolean not null,
  request_token uuid not null default gen_random_uuid(),
  requested_at timestamptz not null default now(),
  request_id bigint,
  status text not null default 'queued' check (status in
    ('queued','processing','checked','skipped','failed','sending','accepted')),
  reason text,
  campaign_id text unique,
  image_sha256 text unique,
  recipient_count int,
  updated_at timestamptz not null default now(),
  primary key (delivery_day, preview)
);

alter table public.daily_ticket_settings enable row level security;
alter table public.daily_ticket_runs enable row level security;
revoke all on public.daily_ticket_settings, public.daily_ticket_runs from public, anon, authenticated, service_role;
grant select on public.daily_ticket_settings to service_role;
grant select, update on public.daily_ticket_runs to service_role;

-- Compare the audience with current, linked, live-mode entitlements.
-- A pending contact that confirmed overnight is checked in Mailchimp itself.
create function public.daily_ticket_members()
returns table(member_hash text)
language sql stable security definer set search_path = ''
as $$
  select distinct m.member_hash
  from public.mailchimp_member_syncs m
  join auth.users u on u.id = m.user_id and lower(u.email) = lower(m.email)
  join public.stripe_customers c on c.user_id = u.id
  join public.stripe_subscriptions s on s.stripe_customer_id = c.stripe_customer_id
  where m.member_hash is not null and m.last_error is null
    and u.deleted_at is null and u.email_confirmed_at is not null
    and (u.banned_until is null or u.banned_until <= now())
    and s.livemode and s.access_status = 'active'
    and s.stripe_status in ('active','trialing')
    and s.current_period_end > now();
$$;
revoke all on function public.daily_ticket_members() from public, anon, authenticated;
grant execute on function public.daily_ticket_members() to service_role;

create function public.dispatch_daily_tickets(preview_only boolean default false)
returns bigint language plpgsql security invoker set search_path = ''
as $$
declare
  local_time timestamp := now() at time zone 'America/New_York';
  token uuid;
  job_id bigint;
begin
  if not preview_only and (extract(hour from local_time) <> 4
      or extract(minute from local_time) >= 30
      or not exists (select 1 from public.daily_ticket_settings where enabled)) then
    return null;
  end if;

  -- A network failure before claim can be retried. Never replay a claimed
  -- live job, even if the mail provider's response was lost.
  insert into public.daily_ticket_runs as r(delivery_day, preview)
    values (case when preview_only and extract(hour from local_time) >= 12
      then local_time::date + 1 else local_time::date end, preview_only)
  on conflict (delivery_day, preview) do update set
    request_token = gen_random_uuid(), requested_at = now(), updated_at = now(),
    status = 'queued', reason = null, recipient_count = null
  where (r.preview and r.status not in ('queued','processing'))
     or (r.status = 'queued' and r.requested_at < now() - interval '5 minutes')
  returning request_token into token;
  if token is null then return null; end if;

  select net.http_post(
    url := 'https://www.lotterysoup.com/api/mailchimp/daily-tickets',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || token),
    body := '{}'::jsonb, timeout_milliseconds := 60000
  ) into job_id;
  update public.daily_ticket_runs set request_id = job_id where request_token = token;
  return job_id;
end;
$$;
revoke all on function public.dispatch_daily_tickets(boolean) from public, anon, authenticated, service_role;

-- UTC covers EDT and EST. Local time guard ignores the other hour.
select cron.schedule('lotterysoup-daily-tickets','0,10 8,9 * * *',
  'select public.dispatch_daily_tickets(false)');
notify pgrst, 'reload schema';
commit;
