# LotterySoup publishing desk

## Publisher instructions

Sign in with the approved publisher account. Open **Publishing desk** from **Account**, or go to /admin. Publisher access does not require buying a subscription.

### Newsletter

1. Under **Daily newsletter**, enter a title and an optional short summary.
2. Choose one HTML file up to 500 KB or one JPG, PNG or WebP image up to 4 MB. Use permanent HTTPS links for images in HTML. Remove email merge tags, embedded scripts and tracking. Check older artwork before closing any previous hosting account.
3. Select **Save & preview**. This creates a private draft. Open any draft again from **Recent uploads**.
4. Under **Image block**, choose an optional JPG, PNG or WebP up to 4 MB, add an accessible description, and select **Save image & preview**. Any filename works. The image appears below the newsletter. Replace or remove it while the issue is a draft.
5. Check the content, dates and image before selecting **Publish newsletter**. The whole issue is immediately visible to active subscribers and stays in their archive. There is no separate release time. A duplicate newsletter with the same image cannot be published twice on the same Eastern date.

### Subscriber alerts

Only the first publication each calendar day in New York queues a general reminder per opted-in device. Alerts open the latest issue. No publication means no alert. Later editions and corrections do not generate another reminder. A draft saved at night remains private until someone publishes it.


Subscribers can select **Enable alerts** on the home page. On iPhone or iPad use Add to Home Screen first, then launch from that icon. Allow notifications on each device. **Turn off alerts** removes that device. A subscriber can still read content without alerts. Push delivery depends on browser, device and network availability.

## Release and operation

- Use the linked LotterySoup project and the existing server and browser Supabase configuration. Stripe remains the billing provider. Existing Supabase account verification and reset emails remain separate from publishing.
- Confirm the owner’s verified Supabase Auth identity before granting publisher access. Use a privileged connection. Replace the placeholder with the owner-approved, confirmed email. Verify exactly one returned account. Do not use profile metadata as authority.

```sql
insert into public.publishers(user_id)
select id from auth.users
where lower(email)=lower('<confirmed owner email>')
and email_confirmed_at is not null and deleted_at is null
and (banned_until is null or banned_until <= now())
returning user_id;
```

- Run the migration and deploy the matching app together. The migration disables the old daily Mailchimp job and adds a private storage bucket. The app removes the Vercel email cron and returns 410 for both old routes. It preserves existing archive records. Keep the old Mailchimp automations paused and do not restore sending.
- The alert job runs every minute and contacts the production route only when devices are queued. It claims up to 50 deliveries, rechecks access and attempts transient failures up to four times. Alert keys are generated on first use and retained server-side. Never copy those keys into client configuration.
- Pause alerts by deactivating the lotterysoup-publication-alerts cron job. Review queued and due items before restarting. The alert_day reservation survives removal of queue entries. Keep the schema and private storage intact during any app rollback. Older readers will omit new image blocks.
- Verify the signed-out redirect, nonpublisher rejection, private draft, home page, test subscription, consent, opt-out and daily alert limit after deployment. Use isolated test recipients. Publishing a real issue will notify opted-in subscribers.
- For testing use Node 24, `node --test tests/*.test.cjs`, `npm run build`, and `bash tests/publishing-postgres.sh` with local PostgreSQL tools. The PostgreSQL test uses a disposable cluster with stubbed Supabase services and no external network.
