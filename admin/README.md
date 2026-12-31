# LotterySoup publishing desk

## Publisher instructions

Sign in with the approved publisher account. Open **Publishing desk** from **Account**, or go to /admin. Publisher access does not require buying a subscription.

### Newsletter

1. Choose **Write newsletter** for a blank issue or **Use daily layout** for ready-made sections. **Reuse** and **Use as template** make a private copy without the previous title, summary or images. Update dates and numbers before publishing.
2. Add a title and optional summary. Type in the body and select text to format it. Use **Normal**, **Heading** or **Subhead** to change a paragraph. Tap **Clear** to stop typing with emphasis or select text first to remove formatting. The chain icon lets you add, edit or remove an HTTPS link. Place the cursor where you want a divider before tapping its button. A tab backup helps restore unsaved text after refresh. Reselect any new photo. Save a private draft before switching devices or closing the tab.
3. In **Image block**, choose one JPG, PNG or WebP up to 4 MB. Add an image description. Any filename works. Use **Preview** to check phone and wide layouts, then **Save private draft**. **Save & preview** goes directly to the saved draft.
4. Review the saved issue. Choose **Edit newsletter** to make changes or **Publish newsletter** to release it to active subscribers. Publishing requires confirmation. Two identical issues with the same artwork cannot be published on the same Eastern date.
5. Open a released issue from **Recent issues** (use **Older issues** to go further back) and select **Edit newsletter** to make a correction. Review and confirm the live update. The issue keeps its URL, original date and daily alert status. A stale tab cannot overwrite a newer version. Use **Use as template** for a new day.

**Imported issues** can still be uploaded as HTML up to 500 KB or a single JPG, PNG or WebP up to 4 MB. Use permanent HTTPS image links in HTML. Remove tracking and email merge tags. Tap text in imported HTML to change it in place. Imported layouts retain their original formatting and use plain-text editing. A flattened image can only be edited at the title, summary and extra image level. The earlier Mailchimp templates are copies of published archive content. Original campaigns stay unchanged.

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
