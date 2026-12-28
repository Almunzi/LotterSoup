# SpotMe20 morning tickets

## Nightly upload

1. Put all tickets for the next delivery in **one clear JPG or PNG** under 10 MB. Check the printed draw information before uploading. The service checks the file name, upload time and exact image bytes, but cannot read the date printed on a ticket.
2. Use the **delivery date in New York** for the name. For example, on December 28 upload `tickets-2026-12-29.jpg` for the morning of December 29.
3. Upload once to the LotterySoup Mailchimp Content Studio. Check that the name was preserved. The upload window starts at noon on the previous day and closes at 4 AM Eastern on delivery day. Remove an incorrect upload before adding its replacement. Two files with the same delivery date cause a skip.
4. Leave the source draft **Email Campaign - Dec 20, 2026, 3:19 PM** unsent and unchanged. Its original audience is broader than the daily ticket audience. There is no need to edit the template, send the draft or retag contacts.

The daily job targets 4 AM Eastern seven days a week. Missing, ambiguous, old or byte-identical previously submitted artwork cannot trigger a new send. Skipped days are not backfilled. Ticket campaigns are excluded from the PWA newsletter archive. The separate welcome sequence remains unchanged.

## Operator notes

- The rendered design comes from Mailchimp draft `08ceba9f7f`, made from saved template `10000232`. Mailchimp returned no usable HTML when the multichannel template was applied by ID alone. Both email-client variants of the original photo must be present for replacement. Revalidate the layout and source constants if replacing the draft.
- The target is the **LotterySoup Access Active** tag. Every subscribed address in that segment must match a confirmed app account with a linked, live, unexpired active or trialing Stripe subscription. A stale extra member stops the campaign. An unlinked checkout or a missing tag does not grant delivery.
- The daily job starts disabled. Apply the migration after the route is deployed. Supabase Cron checks 08:00 and 09:00 UTC and retries an unclaimed request ten minutes later. The New York clock gates delivery across daylight saving changes. Only the scheduler creates single-use job credentials.
- Check the legacy **Daily Powerball Mega Millions tickets** flow for queued contacts and pause that flow before the production switch. Leave the Welcome flow alone. Enabling the new job stops the app from adding the old Customer trigger to new contacts. The daily job does not pause Mailchimp flows or remove existing tags.
- The service requires the existing Mailchimp and Supabase server credentials. No additional shared scheduler secret is needed.

A privileged operator can run a read-only Mailchimp check after installation. The check records its result in Supabase and targets tomorrow after noon. It never creates a campaign or sends an email.

```sql
select public.dispatch_daily_tickets(true);
select delivery_day, preview, status, reason, recipient_count, campaign_id, updated_at
from public.daily_ticket_runs order by updated_at desc limit 10;
```

Only enable after the preview and delivery approval. Replace true with false to stop daily sending. Keep the old Mailchimp flow paused even during a pause.

```sql
update public.daily_ticket_settings set enabled = true where id;
```

An accepted run means Mailchimp accepted the request. Verify actual sends in its campaign report. For a run stuck in processing or sending, check that report and the corresponding draft before taking any further action. Do not retry an ambiguous send or clear a reserved date or photo. For access mismatches, reconcile the active tag with the linked Stripe accounts. For a missing photo, check the stored filename, upload time, format and size.

Run the network-isolated app tests using `node --test tests/daily-tickets.test.cjs` on Node 24.
