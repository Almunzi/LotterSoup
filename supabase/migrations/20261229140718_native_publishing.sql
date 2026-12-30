begin;
create table public.publishers (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.newsletter_issues
  add column block_path text,
  add column block_alt text,
  add column block_hash text,
  add column upload_hash text,
  add column alert_day date unique,
  add constraint consistent_image_block check (
    (block_path is null and block_alt is null and block_hash is null) or
    (block_path is not null and block_alt is not null and block_hash is not null));
create unique index one_release_per_upload on public.newsletter_issues
  (upload_hash,coalesce(block_hash,''),((published_at at time zone 'America/New_York')::date))
  where is_published and upload_hash is not null;

-- Publishing makes the entire issue immediately available.
create function public.set_release_time() returns trigger language plpgsql
set search_path='' as $$
begin
  if new.source='admin' and new.is_published and not old.is_published then
    new.published_at := now();
  end if;
  return new;
end $$;
create trigger set_release before update of is_published on public.newsletter_issues
  for each row execute function public.set_release_time();
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('subscriber-art','subscriber-art',false,4200000,array['image/jpeg','image/png','image/webp']);

create table public.push_identity (
  singleton boolean primary key default true check(singleton),
  public_key text not null, private_key text not null
);
create table public.push_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text unique not null,
  keys jsonb not null,
  registered_at timestamptz not null default now()
);
create index push_devices_owner on public.push_devices(user_id);
create table public.push_queue (
  issue_id uuid references public.newsletter_issues(id) on delete cascade,
  device_id uuid references public.push_devices(id) on delete cascade,
  primary key(issue_id,device_id),
  batch uuid,
  claimed_at timestamptz,
  attempts smallint default 0 not null,
  retry_at timestamptz not null default now()
);
create index push_queue_device on public.push_queue(device_id);
create index push_queue_ready on public.push_queue(retry_at);
alter table public.publishers enable row level security;
alter table public.push_identity enable row level security;
alter table public.push_devices enable row level security;
alter table public.push_queue enable row level security;
revoke all on public.publishers,public.push_devices,public.push_queue,public.push_identity,public.newsletter_issues from public,anon,authenticated;
grant select on public.publishers to service_role;
grant select,insert on public.push_identity to service_role;
grant select,insert,update,delete on public.push_devices,public.push_queue to service_role;
grant select,insert,update,delete on public.newsletter_issues to service_role;

-- Only queued batches cause a network request. Rotate the one-time token on retry.
create function public.queue_publication_alerts() returns void
language plpgsql security invoker set search_path='' as $$
declare
  token uuid := gen_random_uuid();
  today date := (now() at time zone 'America/New_York')::date;
begin
  -- Reserve a day even with no registered devices. Dequeuing a push must never reset the cap.
  if not pg_try_advisory_xact_lock(62914407) then return; end if;
  with released as (
    update public.newsletter_issues set alert_day=today
    where not exists (select from public.newsletter_issues where alert_day=today)
      and id=(select id from public.newsletter_issues
        where source='admin' and is_published and published_at<=now()
          and published_at >= (today::timestamp at time zone 'America/New_York')
        order by published_at,id limit 1)
    returning id,published_at
  )
  insert into public.push_queue(issue_id,device_id)
    select r.id,d.id from released r join public.push_devices d on d.registered_at <= r.published_at
    where r.published_at>now()-interval '6 hours' on conflict do nothing;

  delete from public.push_queue q using public.newsletter_issues i
    where i.id=q.issue_id and (i.alert_day is distinct from today or not i.is_published or i.published_at<now()-interval '6 hours'
      or (q.attempts>=4 and q.retry_at<=now()));

  update public.push_queue q set batch=token,claimed_at=null,
      attempts=attempts+1,retry_at=now()+interval '3 minutes'
    where (issue_id,device_id) in
    (select issue_id,device_id from public.push_queue where retry_at<=now()
      order by retry_at limit 50 for update skip locked);
  if found then
    perform net.http_post(url:='https://www.lotterysoup.com/api/push/dispatch',
      headers:=jsonb_build_object('Authorization','Bearer '||token,'Content-Type','application/json'),
      body:='{}'::jsonb, timeout_milliseconds:=60000);
  end if;
end $$;
revoke execute on function public.queue_publication_alerts() from public,anon,authenticated,service_role;
select cron.schedule('lotterysoup-publication-alerts','* * * * *','select public.queue_publication_alerts()');
select cron.unschedule(jobid) from cron.job where jobname='lotterysoup-daily-tickets';
update public.daily_ticket_settings set enabled=false;
notify pgrst,'reload schema';
commit;
