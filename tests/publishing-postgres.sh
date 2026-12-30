#!/usr/bin/env bash
# Run from the project root. Uses an isolated local Unix socket.
set -eu
unset PGHOSTADDR PGSERVICE PGUSER PGPASSWORD PGSERVICEFILE PGOPTIONS
export PGUSER="$(id -un)"
dir=$(mktemp -d /tmp/ls-publish.XXXXXXXX)
export PGHOST="$dir" PGPORT=55483 PGDATABASE=postgres
initdb -D "$dir/db" -A trust --no-locale -E UTF8 >/dev/null
pg_ctl -D "$dir/db" -o "-h '' -k $dir -p 55483" -l "$dir/log" -w start >/dev/null
trap 'pg_ctl -D "$dir/db" -m fast -w stop >/dev/null; case "$dir" in /tmp/ls-publish.????????) /bin/rm -rf -- "$dir";; esac' EXIT
sed -E '/^create extension if not exists pg_(cron|net);/d' supabase/migrations/20261228000000_daily_tickets.sql > "$dir/daily.sql"
psql -XqAt -v ON_ERROR_STOP=1 -v daily="$dir/daily.sql" <<'SQL'
create role anon; create role authenticated; create role service_role;
create schema auth; create schema storage; create schema cron; create schema net;
create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,raw_user_meta_data jsonb); create function auth.uid() returns uuid language sql as 'select null::uuid';
create table storage.buckets(id text,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
\i supabase/migrations/20260918000000_phase_2_stripe.sql
create table cron.job(jobid serial primary key,jobname text);
create function cron.schedule(text,text,text) returns int language sql as $$insert into cron.job(jobname) values($1) returning jobid;$$;
create function cron.unschedule(int) returns boolean language sql as $$delete from cron.job where jobid=$1 returning true;$$;
create table calls(id serial, body jsonb);
create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds int) returns bigint language sql as $$insert into public.calls(body) values($3) returning id;$$;
\i supabase/migrations/20260921000000_phase_3_auth_pwa.sql
\i supabase/migrations/20260923000000_phase_4_mailchimp.sql
\i :daily
update daily_ticket_settings set enabled=true;
\i supabase/migrations/20261229140718_native_publishing.sql
\i supabase/migrations/20261229162000_restrict_trigger_access.sql
do $$
declare day date := (now() at time zone 'America/New_York')::date;
begin
assert not has_table_privilege('authenticated','publishers','insert');
assert not has_table_privilege('anon','push_identity','select');
assert not has_table_privilege('authenticated','newsletter_issues','select');
assert not has_function_privilege('anon','queue_publication_alerts()','execute');
assert not has_function_privilege('anon','handle_new_user()','execute');
assert (select count(*) from cron.job)=1 and (select jobname='lotterysoup-publication-alerts' from cron.job);
assert not (select enabled from daily_ticket_settings);
assert (select count(*) from newsletter_issues)=1;
insert into auth.users values(gen_random_uuid());
insert into push_devices(user_id,endpoint,keys) select id,'fixture','{}' from auth.users;
insert into newsletter_issues(slug,source,title,excerpt,image_path,published_at,upload_hash,is_published)
values ('old','admin','old','','/test',now()-interval '1 day','same',true),
('issue','admin','issue','','/test',now(),'same',false),
('duplicate','admin','duplicate','','/test',now(),'same',false),
('correction','admin','correction','','/test',now(),'same',false),
('later','admin','later','','/test',now(),'new',false);
perform queue_publication_alerts();
assert (select count(*) from calls)=0;
update newsletter_issues set is_published=true where slug='issue';
assert (select published_at=now() from newsletter_issues where slug='issue');
begin
  update newsletter_issues set is_published=true where slug='duplicate';
  raise exception 'duplicate accepted';
exception when unique_violation then null;
end;
update newsletter_issues set block_path='/new.webp',block_alt='Illustration',block_hash='b',is_published=true
  where slug='correction';
perform queue_publication_alerts(); perform queue_publication_alerts();
assert (select count(*) from calls)=1;
assert (select count(*) from push_queue)=1;
assert (select count(*) from newsletter_issues where alert_day=day)=1;
assert (select alert_day is null from newsletter_issues where slug='old');
update push_queue set retry_at=now();
perform queue_publication_alerts();
assert (select attempts from push_queue)=2;
delete from push_devices;
assert not exists(select from push_queue);
insert into push_devices(user_id,endpoint,keys) select id,'new','{}' from auth.users;
update newsletter_issues set is_published=true where slug='later';
perform queue_publication_alerts();
assert (select count(*) from calls)=2;
assert not exists(select from push_queue);
assert (select (timestamp '2026-03-09 00:00' at time zone 'America/New_York')-
  (timestamp '2026-03-08 00:00' at time zone 'America/New_York')=interval '23 hours');
end $$;
select 'PASS private grants, migration, same-day cap, yesterday, duplicate, changed image, retry and revoke';
SQL
