import Image from "next/image";
import type { NewsletterIssue } from "../lib/content/issues";

type IssueCoverProps = {
  issue: NewsletterIssue;
  sizes: string;
  priority?: boolean;
};

export function IssueCover({ issue, sizes, priority = false }: IssueCoverProps) {
  if (issue.imagePath) {
    return <Image
      src={`/api/issues/${encodeURIComponent(issue.slug)}/image`}
      fill
      sizes={sizes}
      priority={priority}
      unoptimized
      alt={`${issue.title} cover`}
    />;
  }

  if (issue.thumbnailUrl) {
    return <img
      src={issue.thumbnailUrl}
      alt={`${issue.title} cover`}
      loading={priority ? "eager" : "lazy"}
      referrerPolicy="no-referrer"
    />;
  }

  const date = new Date(issue.publishedAt);
  const month = date.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
  return <div className="issue-date-cover" aria-hidden="true">
    <strong>{month}</strong>
    <span>{date.getUTCDate()}</span>
    <small>{date.getUTCFullYear()}</small>
  </div>;
}
