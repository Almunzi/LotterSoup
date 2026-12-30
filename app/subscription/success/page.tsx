import type Stripe from "stripe";
import { ArrowRight, Check, Shield } from "../../../components/icons";
import { PendingForm, PendingSubmitButton } from "../../../components/pending-form";
import { SiteFooter } from "../../../components/site-footer";
import { SiteHeader } from "../../../components/site-header";
import { billingPlans, getPlanIdForStripePrice, isBillingPlanId, type BillingPlanId } from "../../../lib/billing/plans";
import { getStripe } from "../../../lib/billing/stripe";
import { subscriptionAllowsAccess } from "../../../lib/billing/subscription-status";
import { linkCheckoutToUser } from "../../../lib/auth/link-subscription";
import { normalizeEmail } from "../../../lib/auth/validation";
import { syncCompletedCheckout } from "../../../lib/billing/sync";
import { getFreshAuthenticatedUser } from "../../../lib/auth/session";

export const dynamic = "force-dynamic";
export const metadata = { title: "Subscription Confirmed" };

type PageProps = {
  searchParams: Promise<{ session_id?: string | string[] }>;
};

function formatDate(timestamp: number | null) {
  if (!timestamp) return null;
  return new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" })
    .format(new Date(timestamp * 1000));
}

export default async function SubscriptionSuccessPage({ searchParams }: PageProps) {
  const user = await getFreshAuthenticatedUser();
  const value = (await searchParams).session_id;
  const sessionId = Array.isArray(value) ? value[0] : value;
  let planId: BillingPlanId | null = null;
  let actualPrice: string | null = null;
  let trialEnds: string | null = null;
  let confirmed = false;
  let linked = false;
  let differentAccount = false;

  if (sessionId?.startsWith("cs_")) {
    try {
      const session = await getStripe().checkout.sessions.retrieve(sessionId, {
        expand: ["subscription"],
      });
      const subscription = typeof session.subscription === "object"
        ? session.subscription as Stripe.Subscription
        : null;
      const price = subscription?.items.data[0]?.price;
      const priceId = price?.id;
      if (price?.currency === "usd" && price.unit_amount != null) {
        actualPrice = new Intl.NumberFormat("en-US", {style:"currency",currency:"USD"}).format(price.unit_amount/100);
      }

      const metadataPlan = session.metadata?.plan_id;
      planId = isBillingPlanId(metadataPlan) ? metadataPlan : getPlanIdForStripePrice(priceId);
      trialEnds = formatDate(subscription?.trial_end || null);
      confirmed = Boolean(planId) && session.mode === "subscription" && session.status === "complete" && Boolean(
        subscription && subscriptionAllowsAccess(subscription.status),
      );

      // A shared device can still be signed in as a different subscriber.
      if (confirmed && subscription && planId) {
        differentAccount = Boolean(user && (
          normalizeEmail(user.email || "") !== normalizeEmail(session.customer_details?.email || "")
          || (session.client_reference_id && session.client_reference_id !== user.id)
        ));
        if (user && !differentAccount) {
          await linkCheckoutToUser(sessionId, user);
          linked = true;
        } else {
          // Persist the verified checkout even if webhook delivery is delayed.
          await syncCompletedCheckout(session);
        }
      }
    } catch (error) {
      console.error("Unable to confirm Stripe Checkout session", error);
    }
  }

  const plan = planId ? billingPlans[planId] : null;

  return <>
    <SiteHeader />
    <main className="status-main">
      <section className="shell status-card">
        <div className={`status-icon${confirmed ? " success" : ""}`}>{confirmed ? <Check /> : <Shield />}</div>
        <p className="section-label">{confirmed ? "Subscription confirmed" : "Confirmation pending"}</p>
        <h1>{confirmed ? "Welcome to LotterySoup." : "We could not confirm this checkout."}</h1>
        {confirmed ? <>
          <p>Your {plan?.name.toLowerCase() || "selected"} subscription is set up. Your first seven days are free{trialEnds ? ` through ${trialEnds}` : ""}.</p>
          <div className="status-details">
            <div><span>Plan</span><strong>{plan ? actualPrice ? `${plan.name} · ${actualPrice} ${plan.period}` : plan.name : "LotterySoup subscription"}</strong></div>
            <div><span>Account</span><strong>{linked ? "Linked" : "Setup required"}</strong></div>
          </div>
          <div className="status-actions">
            {differentAccount ? (
              <PendingForm action="/auth/logout" method="post">
                <input type="hidden" name="session_id" value={sessionId} />
                <PendingSubmitButton pendingLabel="Signing out…">Switch accounts</PendingSubmitButton>
              </PendingForm>
            ) : linked ? (
              <a className="button" href="/app">Open subscriber app <ArrowRight /></a>
            ) : !user ? (
              <a className="button" href={`/signup?session_id=${encodeURIComponent(sessionId || "")}`}>Create subscriber account <ArrowRight /></a>
            ) : (
              <a className="button" href={`/subscription/success?session_id=${encodeURIComponent(sessionId || "")}`}>Retry linking</a>
            )}
            {linked && <PendingForm action="/api/stripe/portal" method="post">
              <input type="hidden" name="session_id" value={sessionId} />
              <PendingSubmitButton className="button button-outline" pendingLabel="Opening Stripe…">Manage billing</PendingSubmitButton>
            </PendingForm>}
          </div>
          {differentAccount && <p role="alert">You’re signed in with a different account. Switch accounts and use the email from checkout. You don’t need to pay again.</p>}
          {user && !differentAccount && !linked && <p role="alert">Your subscription is confirmed, but we couldn’t link your login. Retry linking without paying again.</p>}
          {!user && <p className="status-footnote">Create your login with the same email used at checkout to open the subscriber app.</p>}
        </> : <>
          <p>The payment may still be processing, or this confirmation link may be incomplete. Please check your Stripe receipt or contact team@lotterysoup.com.</p>
          <a className="button" href="/#pricing">Return to pricing</a>
        </>}
      </section>
    </main>
    <SiteFooter />
  </>;
}
