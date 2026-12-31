import { getPublishedIssue } from "../../lib/content/issues";
import { templateBody } from "../../admin/upload";
import { NewsletterEditor } from "./editor";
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
  searchParams: Promise<{
    preview?: string;
    done?: string;
    edit?: string;
    reuse?: string;
    write?: string;
    page?: string;
  }>;
}) {
  const user = await getFreshAuthenticatedUser();
  if (!user) redirect("/login");
  if (!user.email_confirmed_at || !(await isPublisher(user.id))) notFound();
  const { preview, done, edit, reuse, write, page } = await searchParams;
  const pageNumber = page && /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1;
  const pageSize = 15;
  const offset = (pageNumber - 1) * pageSize;
  const selected = edit || preview;
  const composing = !!(edit || reuse || write);
  const db = getSupabaseAdmin();
  const { data: rows, error } =
    selected || composing
      ? { data: [], error: null }
      : await db
          .from("newsletter_issues")
          .select("id,title,is_published,published_at,created_at,updated_at,slug,image_path")
          .eq("source", "admin")
          .order("updated_at", { ascending: false })
          .order("id")
          .range(offset, offset + pageSize);
  if (error) throw Error("Publishing desk unavailable");
  const { data: item, error: failure } = selected
    ? await db
        .from("newsletter_issues")
        .select(
          "id,slug,title,excerpt,is_published,published_at,image_path,content_html,block_path,block_alt,updated_at",
        )
        .eq("source", "admin")
        .eq("id", selected)
        .maybeSingle()
    : { data: null, error: null };
  if (selected && (!item || failure || (write && !edit))) notFound();
  const template = reuse ? await getPublishedIssue(reuse) : null;
  if (reuse && (!template?.contentHtml || selected)) notFound();
  const { data: archive } =
    !selected && !composing
      ? await db
          .from("newsletter_issues")
          .select("slug,title,published_at")
          .eq("source", "mailchimp")
          .eq("is_published", true)
          .lte("published_at", new Date().toISOString())
          .order("published_at", { ascending: false })
          .limit(5)
      : { data: null };
  const mode = edit ? "Edit newsletter" : reuse ? "Use template" : "New newsletter";
  const recent =
    pageNumber === 1 &&
    rows
      .filter((row) => row.is_published && !row.image_path)
      .sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at))[0];
  const daily = write === "daily";
  const messages: Record<string, string> = {
    published: "Newsletter published. Subscribers can read it now.",
    discard: "Draft discarded.",
  };
  return (
    <main className="desk">
      <header>
        <div className="shell">
          <a href="/admin" className="subscriber-brand">
            <img src="/lotterysoup-logo.jpg" alt="LotterySoup" />
          </a>
          <strong>Publisher</strong>
          <a href="/account">Account</a>
          <form method="post" action="/auth/logout">
            <button>Log out</button>
          </form>
        </div>
      </header>
      <div className="shell deskBody">
        <p className="section-label">LotterySoup / Admin</p>
        <h1>{composing ? mode : item ? "Preview" : "Publishing desk"}</h1>
        {done && Object.hasOwn(messages, done) && (
          <p role="status" className="notice">
            {messages[done]}
          </p>
        )}
        {composing ? (
          <NewsletterEditor
            key={edit || reuse || write}
            storageKey={["issue", user.id, edit || reuse || write].join(":")}
            id={item?.id}
            version={item?.updated_at}
            published={!!item?.is_published}
            title={item?.title ?? ""}
            excerpt={item?.excerpt ?? ""}
            imageIssue={!!item?.image_path}
            hasBlock={!!item?.block_path}
            blockAlt={item?.block_alt}
            template={template?.title}
            daily={daily}
            html={
              template?.contentHtml
                ? templateBody(template.contentHtml)
                : sanitizeMailchimpHtml(item?.content_html || "")
            }
          />
        ) : item ? (
          <>
            <Link className="back" href="/admin">
              ← Back to publishing desk
            </Link>
            <div className="deskActions">
              <Link className="button" href={"/admin?edit=" + item.id}>
                Edit newsletter
              </Link>
              {item.is_published && item.content_html && (
                <Link className="button button-outline" href={"/admin?reuse=" + item.slug}>
                  Use as template
                </Link>
              )}
              {!item.is_published && (
                <a className="back" href="#release">
                  Jump to publishing
                </a>
              )}
            </div>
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
                <div id="release">
                  <DraftControls id={item.id} version={item.updated_at} hasImage={!!item.block_path} />
                </div>
              )}
            </section>
          </>
        ) : (
          <div className="deskGrid">
            <div className="deskStack">
              <section className="paper startIssue">
                <p className="section-label">Newsletter editor</p>
                <h2>Start today’s issue</h2>
                <p>Write, add a photo and check the mobile preview before publishing.</p>
                <Link href="/admin?write=blank" className="button">
                  Write newsletter
                </Link>
                <Link href="/admin?write=daily" className="button button-outline">
                  Use daily layout
                </Link>
                {recent && (
                  <Link className="back" href={"/admin?reuse=" + recent.slug}>
                    Reuse “{recent.title}” →
                  </Link>
                )}
                {archive?.length ? (
                  <details>
                    <summary>Imported templates · text edits only</summary>
                    {archive.map((row) => (
                      <Link className="back" key={row.slug} href={"/admin?reuse=" + row.slug}>
                        {row.title}
                      </Link>
                    ))}
                  </details>
                ) : null}
              </section>
              <a className="back jumpIssues" href="#issues">
                View drafts and published issues ↓
              </a>
              <Composer />
            </div>
            <section className="paper ledger">
              <h2 id="issues">{pageNumber === 1 ? "Recent issues" : "Earlier issues"}</h2>
              <small>All times Eastern</small>
              {!rows.length && pageNumber === 1 && (
                <p>
                  Saved drafts and releases will appear here. Open a draft to review it before publishing.
                </p>
              )}
              {rows.slice(0, pageSize).map((row) => (
                <Link key={row.id} href={"/admin?preview=" + row.id}>
                  <span className={!row.is_published ? "draft" : "live"}>
                    {!row.is_published ? "Draft" : "Published"}
                  </span>
                  <b>{row.title}</b>
                  <small>{date(row.is_published ? row.published_at : row.updated_at)} →</small>
                </Link>
              ))}
              {pageNumber > 1 && !rows.length && <p>No more issues on this page.</p>}
              {(pageNumber > 1 || rows.length > pageSize) && (
                <nav className="deskActions" aria-label="Issue pages">
                  {pageNumber > 1 && (
                    <Link className="back" href={"/admin?page=" + (pageNumber - 1) + "#issues"}>
                      ← Newer issues
                    </Link>
                  )}
                  {rows.length > pageSize && (
                    <Link className="back" href={"/admin?page=" + (pageNumber + 1) + "#issues"}>
                      Older issues →
                    </Link>
                  )}
                </nav>
              )}
            </section>
          </div>
        )}
      </div>
    </main>
  );
}
