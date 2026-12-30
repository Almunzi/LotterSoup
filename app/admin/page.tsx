import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getFreshAuthenticatedUser } from "../../lib/auth/session";
import { getSupabaseAdmin } from "../../lib/billing/supabase-admin";
import { createPrivatePageMetadata } from "../../lib/seo";
import { sanitizeMailchimpHtml } from "../../lib/mailchimp/sanitize";
import { isPublisher } from "../../admin/server";
import { Composer, DraftControls } from "./controls";
import "./studio.css";

export const metadata = createPrivatePageMetadata("Publishing desk");
export const dynamic = "force-dynamic";

function date(value: string) {
  return new Date(value).toLocaleString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default async function Desk({
  searchParams,
}: {
  searchParams: Promise<{ preview?: string; done?: string }>;
}) {
  const user = await getFreshAuthenticatedUser();
  if (!user) redirect("/login");
  if (!user.email_confirmed_at || !(await isPublisher(user.id))) notFound();
  const { preview, done } = await searchParams;
  const db = getSupabaseAdmin();
  const { data: rows, error } = await db
    .from("newsletter_issues")
    .select("id,title,is_published,published_at,created_at")
    .eq("source", "admin")
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw Error("Publishing desk unavailable");
  const { data: item, error: failure } = preview
    ? await db
        .from("newsletter_issues")
        .select(
          "id,title,excerpt,is_published,published_at,image_path,content_html,block_path,block_alt,updated_at",
        )
        .eq("source", "admin")
        .eq("id", preview)
        .maybeSingle()
    : { data: null, error: null };
  if (preview && (!item || failure)) notFound();
  const messages: Record<string, string> = {
    published: "Newsletter published. Subscribers can read it now.",
    discard: "Draft discarded.",
  };
  return (
    <main className="desk">
      <header>
        <div className="shell">
          <Link href="/admin" className="subscriber-brand">
            <img src="/lotterysoup-logo.jpg" alt="LotterySoup" />
          </Link>
          <strong>Publisher</strong>
          <Link href="/account">Account</Link>
          <form method="post" action="/auth/logout">
            <button>Log out</button>
          </form>
        </div>
      </header>
      <div className="shell deskBody">
        <p className="section-label">LotterySoup / Admin</p>
        <h1>{item ? "Preview" : "Publishing desk"}</h1>
        {done && Object.hasOwn(messages, done) && (
          <p role="status" className="notice">
            {messages[done]}
          </p>
        )}
        {item ? (
          <>
            <Link className="back" href="/admin">
              ← Back to publishing desk
            </Link>
            <section className="paper review">
              <p className="section-label">
                {!item.is_published ? "Private draft" : "Published"} · Newsletter
              </p>
              <h2>{item.title}</h2>
              <p>{item.excerpt}</p>
              {item.image_path ? (
                <img className="proof" alt={item.title} src={"/api/admin/" + item.id} />
              ) : (
                <article
                  className="mailchimp-issue"
                  dangerouslySetInnerHTML={{ __html: sanitizeMailchimpHtml(item.content_html) }}
                />
              )}
              {item.block_path && (
                <img
                  className="proof"
                  alt={item.block_alt}
                  src={"/api/admin/" + item.id + "?block=1&v=" + encodeURIComponent(item.updated_at)}
                />
              )}
              {!item.is_published && (
                <DraftControls id={item.id} version={item.updated_at} hasImage={!!item.block_path} />
              )}
            </section>
          </>
        ) : (
          <div className="deskGrid">
            <Composer />
            <section className="paper ledger">
              <h2>Recent uploads</h2>
              <small>All times Eastern</small>
              {!rows.length && (
                <p>
                  Saved drafts and releases will appear here. Open a draft to review it before publishing.
                </p>
              )}
              {rows.map((row) => (
                <Link key={row.id} href={"/admin?preview=" + row.id}>
                  <span className={!row.is_published ? "draft" : "live"}>
                    {!row.is_published ? "Draft" : "Published"}
                  </span>
                  <b>{row.title}</b>
                  <small>{date(row.is_published ? row.published_at : row.created_at)} →</small>
                </Link>
              ))}
            </section>
          </div>
        )}
      </div>
    </main>
  );
}
