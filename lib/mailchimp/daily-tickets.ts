import "server-only";
import { createHash } from "node:crypto";
import { mailchimpRequest } from "./client";
import { getMailchimpConfig } from "./config";
import { dailySubject as SUBJECT, dailyTitlePrefix, ticketTemplate as TEMPLATE } from "./ticket-settings";

// Mailchimp's multichannel template API returns no HTML. This unsent source
// draft is the rendered copy of Alex's saved SpotMe20 lottery tickets design.
const SOURCE = "08ceba9f7f";
const ACTIVE = 43808;
const SAMPLE = "6aa0805e-fd56-0610-6cf0-3992e138b83b.jpg";
const SAMPLE_HASH = "094611573485ea20c0103d5daa5718ae6f43b5d383e365ed1570c17378db12de";
const clock = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function inTicketWindow(day: string, now = new Date()) {
  const local = clock.format(now);
  return local.startsWith(day + " 04:") && Number(local.slice(-2)) < 30;
}

type FileEntry = { name: string; full_size_url: string; type: string; size: number; created_at: string };
type Campaign = {
  id: string; type: string; status: string; content_type: string;
  settings: { title: string; subject_line: string; template_id: number; reply_to: string };
  recipients: { list_id: string; recipient_count: number; segment_opts?: {
    saved_segment_id: number;
    conditions: { field: string; op: string; value: number }[];
  }};
};

export function ticketFile(files: FileEntry[], day: string) {
  const pattern = new RegExp("^tickets-" + day + "\\.(jpe?g|png)$", "i");
  const matches = files.filter(f => pattern.test(f.name));
  if (matches.length !== 1) return null;
  const file = matches[0];
  const yesterday = new Date(Date.parse(day + "T00:00Z") - 86400000).toISOString().slice(0, 10);
  const uploaded = clock.format(new Date(file.created_at));
  if (uploaded < yesterday + " 12:00" || uploaded >= day + " 04:00") return null;
  if (file.type !== "image" || !(file.size > 0 && file.size <= 10_000_000)) return null;
  return file;
}

export function renderTickets(html: string, photo: string) {
  const images = [...html.matchAll(/<img\b[^>]*?\bsrc="([^"]+)"/gi)].map(m => m[1]);
  const original = images.find(s => s.endsWith("/images/" + SAMPLE));
  if (!original || !/^https:\/\/mcusercontent\.com\/[a-z0-9]+\/images\/[a-z0-9-]+\.(jpe?g|png)$/i.test(photo)
      || !photo.startsWith(original.slice(0, -SAMPLE.length)) || images.includes(photo)
      || html.split(original).length !== 3 || images.filter(src => src === original).length !== 2
      || !html.includes("*|UNSUB|*")) throw Error("unexpected_ticket_layout");
  return html.replaceAll(original, photo);
}

async function fingerprint(photo: string) {
  const response = await fetch(photo, { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000) });
  if (!response.ok || !/^image\/(jpeg|png)\b/i.test(response.headers.get("content-type") || "")
    || Number(response.headers.get("content-length")) > 10_000_000) throw Error("invalid_photo");
  const bytes = Buffer.from(await response.arrayBuffer());
  const png = bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"));
  const jpeg = bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"));
  if ((!png && !jpeg) || bytes.length > 10_000_000) throw Error("invalid_photo");
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest === SAMPLE_HASH) throw Error("sample_photo");
  return digest;
}

export function verifyDraft(campaign: Campaign, audience: string, title: string, count: number) {
  const target = campaign.recipients;
  const segment = target.segment_opts;
  const condition = segment?.conditions?.[0];
  if (campaign.type !== "regular" || campaign.status !== "save" || campaign.settings.title !== title
    || target.list_id !== audience || count < 1 || target.recipient_count !== count
    || segment?.saved_segment_id !== ACTIVE || segment.conditions?.length !== 1
    || condition?.field !== "static_segment" || condition.op !== "static_is" || condition.value !== ACTIVE)
    throw Error("unsafe_audience");
}

async function confirmedMembers(list: string) {
  const ids = new Set<string>();
  const path = "/lists/" + encodeURIComponent(list) + "/segments/" + ACTIVE;
  const segment = await mailchimpRequest<{ name: string; type: string }>(path);
  if (segment.name !== "LotterySoup Access Active" || segment.type !== "static") throw Error("wrong_tag");
  let offset = 0;
  while (true) {
    const page = await mailchimpRequest<{ members: { id: string; status: string }[]; total_items: number }>(
      path + "/members?count=1000&offset=" + offset + "&fields=members.id,members.status,total_items");
    for (const member of page.members) if (member.status === "subscribed") ids.add(member.id);
    offset += page.members.length;
    if (offset >= page.total_items) return ids;
    if (!page.members.length) throw Error("incomplete_audience");
  }
}

type Run = {
  day: string;
  preview: boolean;
  eligible: () => Promise<Set<string>>;
  record: (values: Record<string, unknown>) => Promise<void>;
  enabled: () => Promise<boolean>;
};

export async function deliverTickets(run: Run) {
  const { day, preview, record } = run;
  const { audienceId } = getMailchimpConfig();
  const title = dailyTitlePrefix + day;
  // A distinct subject keeps Gmail from folding new ticket images into an older thread.
  const dateLabel = new Date(day + "T00:00:00Z").toLocaleDateString("en-US", {
    timeZone: "UTC", month: "short", day: "numeric", year: "numeric",
  });
  const subject = SUBJECT + " — " + dateLabel;
  const [source, content, library, members, allowed] = await Promise.all([
    mailchimpRequest<Campaign>("/campaigns/" + SOURCE),
    mailchimpRequest<{ html: string }>("/campaigns/" + SOURCE + "/content"),
    mailchimpRequest<{ files: FileEntry[] }>("/file-manager/files?count=1000&sort_field=added_date&sort_dir=DESC&fields=files.name,files.type,files.size,files.created_at,files.full_size_url"),
    confirmedMembers(audienceId),
    run.eligible(),
  ]);
  if (source.status !== "save" || source.type !== "regular" || source.recipients.list_id !== audienceId
    || source.settings.template_id !== TEMPLATE || source.settings.subject_line !== SUBJECT || !source.settings.reply_to)
    throw Error("invalid_source");
  if ([...members].some(id => !allowed.has(id))) throw Error("access_mismatch");
  const image = ticketFile(library.files, day);
  const count = members.size;
  const reason = !image ? "missing_or_ambiguous_photo" : !count ? "no_recipients" : null;
  if (!image) {
    await record({ status: preview ? "checked" : "skipped", reason, recipient_count: count });
    return;
  }

  const html = renderTickets(content.html, image.full_size_url);
  const digest = await fingerprint(image.full_size_url);
  if (!count || preview) {
    await record({ status: preview ? "checked" : "skipped", reason, recipient_count: count });
    return;
  }
  if (!inTicketWindow(day) || !await run.enabled()) throw Error("send_closed");
  // The unique digest is reserved before campaign creation. Never automatically
  // resend a photo after an ambiguous response from Mailchimp.
  await record({ image_sha256: digest, recipient_count: count });
  // Keep the original template ID on the source only. Selecting it again
  // on the destination lets Mailchimp overwrite our rendered HTML on save.
  const draft = await mailchimpRequest<Campaign>("/campaigns", {
    method: "POST",
    body: JSON.stringify({
      type: "regular",
      recipients: { list_id: audienceId, segment_opts: { saved_segment_id: ACTIVE } },
      settings: { title, subject_line: subject, auto_footer: false,
        from_name: "SpotMe20.com", reply_to: source.settings.reply_to },
    }),
  });
  const path = "/campaigns/" + encodeURIComponent(draft.id);
  await record({ campaign_id: draft.id });
  await mailchimpRequest(path + "/content", { method: "PUT", body: JSON.stringify({ html }) });
  const [saved, actual, checklist, finalMembers, finalAllowed] = await Promise.all([
    mailchimpRequest<Campaign>(path),
    mailchimpRequest<{ html: string }>(path + "/content"),
    mailchimpRequest<{ is_ready: boolean }>(path + "/send-checklist"),
    confirmedMembers(audienceId),
    run.eligible(),
  ]);
  verifyDraft(saved, audienceId, title, count);
  if (finalMembers.size !== count || [...finalMembers].some(id => !members.has(id) || !finalAllowed.has(id)))
    throw Error("audience_changed");
  if (saved.settings.subject_line !== subject || !checklist.is_ready || saved.content_type !== "html" || !actual.html?.includes("*|UNSUB|*")
    || actual.html.includes(SAMPLE) || actual.html.split(image.full_size_url).length !== 3)
    throw Error("invalid_content");
  if (!inTicketWindow(day) || !await run.enabled()) throw Error("send_closed");
  await record({ status: "sending" });
  await mailchimpRequest(path + "/actions/send", { method: "POST" });
  await record({ status: "accepted" });
}
