import Image from "next/image";
import { formatIssueDate, type NewsletterIssue } from "../lib/content/issues";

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

  return <div className="issue-date-cover" aria-hidden="true">
    <strong>{formatIssueDate(issue, { month: "short" })}</strong>
    <span>{formatIssueDate(issue, { day: "numeric" })}</span>
    <small>{formatIssueDate(issue, { year: "numeric" })}</small>
  </div>;
}
