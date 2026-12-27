import "server-only";

import { getSupabaseAdmin } from "../billing/supabase-admin";
import { sanitizeMailchimpHtml } from "../mailchimp/sanitize";

export type NewsletterIssue = {
  slug: string;
  title: string;
  excerpt: string;
  imagePath: string | null;
  imageWidth: number;
  imageHeight: number;
  contentHtml: string | null;
  thumbnailUrl: string | null;
  source: "local" | "mailchimp";
  publishedAt: string;
};

const bundledIssue: NewsletterIssue = {
  slug: "weekly-lottery-update",
  title: "Your Weekly Lottery Update",
  excerpt: "Powerball, Mega Millions, number trends, lottery news, and the weekly AI number generator.",
  imagePath: "/weekly-newsletter.png",
  imageWidth: 1080,
  imageHeight: 2410,
  contentHtml: null,
  thumbnailUrl: "/newsletter-header.png",
  source: "local",
  publishedAt: "2026-09-21T00:00:00.000Z",
};

type IssueRow = {
  slug: string;
  title: string;
  excerpt: string;
  image_path: string | null;
  image_width: number;
  image_height: number;
  content_html: string | null;
  thumbnail_url: string | null;
  source: string;
  published_at: string;
};

// Mailchimp's campaign HTML still contains email-only merge fields. Clean
// them at read time so archived editions benefit too, then always sanitize.
function readerHtml(html: string, publishedAt: string) {
  const body = html
    .replace(/^\s*\.?\s*\*\|MC:SUBJECT\|\*/i, "")
    .replace(/<(div|span)\b[^>]*>\s*\*\|MC_PREVIEW_TEXT\|\*[^<]*<\/\1>/i, "")
    .replace(/(?:(?:Having trouble viewing this email\?|\|)\s*)?<a\b[^>]*\shref="\*\|(?:ARCHIVE|UPDATE_PROFILE|UNSUB)\|\*"[^>]*>[\s\S]*?<\/a>/gi, "")
    .replaceAll("*|CURRENT_YEAR|*", publishedAt.slice(0, 4))
    .replaceAll("*|LIST:COMPANY|*", "LotterySoup")
    .replaceAll("*|Member|*", "our subscribers")
    .replace(/\*\|(?:LIST:ADDRESS|LIST:DESCRIPTION|HTML:LIST_ADDRESS_HTML)\|\*/g, "")
    .replace(/Displaying [^<>\n]+\.html\.\s*$/i, "");
  return sanitizeMailchimpHtml(body).trim();
}

// When Mailchimp supplies the full plain-text email instead of preview
// copy, the archive excerpt ends mid-sentence or contains merge fields.
function readerExcerpt(excerpt: string) {
  if (excerpt.length < 300 && !excerpt.includes("*|")) return excerpt;
  const preview = excerpt.replace(/^\.\s+/, "").split("*|")[0].trim();
  return preview.match(/^.*?[.!?](?=\s|$)/)?.[0] || preview;
}

function toIssue(row: IssueRow): NewsletterIssue {
  return {
    slug: row.slug,
    title: row.title,
    excerpt: row.source === "mailchimp" ? readerExcerpt(row.excerpt) : row.excerpt,
    imagePath: row.image_path?.startsWith("/") ? row.image_path : null,
    imageWidth: row.image_width,
    imageHeight: row.image_height,
    contentHtml: row.content_html ? readerHtml(row.content_html, row.published_at) : null,
    thumbnailUrl: row.thumbnail_url?.startsWith("https://") ? row.thumbnail_url : null,
    source: row.source === "mailchimp" ? "mailchimp" : "local",
    publishedAt: row.published_at,
  };
}

export async function getPublishedIssues() {
  try {
    const { data, error } = await getSupabaseAdmin()
      .from("newsletter_issues")
      .select("slug, title, excerpt, image_path, image_width, image_height, content_html, thumbnail_url, source, published_at")
      .eq("is_published", true)
      .order("published_at", { ascending: false });

    if (error) throw new Error(error.message);
    if (!data?.length) return [bundledIssue];
    // Campaign IDs change on resends. Keep the newest copy of each day's
    // rendered edition, including its images and links in the comparison.
    const seen = new Set<string>();
    return (data as IssueRow[]).map(toIssue).filter(issue => {
      if (issue.source !== "mailchimp" || !issue.contentHtml) return true;
      const key = issue.publishedAt.slice(0, 10) + issue.contentHtml;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  } catch (error) {
    console.error("Unable to load newsletter archive; using bundled issue", error);
    return [bundledIssue];
  }
}

export async function getLatestIssue() {
  return (await getPublishedIssues())[0];
}

export async function getPublishedIssue(slug: string) {
  return (await getPublishedIssues()).find((issue) => issue.slug === slug) || null;
}

export function formatIssueDate(value: string) {
  return new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })
    .format(new Date(value));
}
