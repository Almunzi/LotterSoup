import { redirect } from "next/navigation";
import { IssueReader } from "../../../../components/issue-reader";
import { requireSubscriber } from "../../../../lib/auth/authorization";
import { getLatestIssue } from "../../../../lib/content/issues";

export const dynamic = "force-dynamic";
export const metadata = { title: "Latest Issue" };

export default async function LatestIssuePage() {
  await requireSubscriber();
  const issue = await getLatestIssue();
  if (!issue) redirect("/app/archive");
  return <IssueReader issue={issue} />;
}
