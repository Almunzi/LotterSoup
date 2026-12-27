import "server-only";

import type { User } from "@supabase/supabase-js";
import { isBillingPlanId } from "../billing/plans";
import { getStripe } from "../billing/stripe";
import { syncCompletedCheckout } from "../billing/sync";
import { getSupabaseAdmin } from "../billing/supabase-admin";
import { safeSyncMailchimpSubscriberForUserId } from "../mailchimp/subscribers";
import { normalizeEmail } from "./validation";

function customerId(value: string | { id: string } | null) {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

function userHasEmail(user: User) {
  return Boolean(user.email);
}

export async function getCheckoutIdentity(sessionId: string) {
  if (!sessionId.startsWith("cs_")) return null;

  try {
    const session = await getStripe().checkout.sessions.retrieve(sessionId);
    const stripeCustomerId = customerId(session.customer);
    const email = session.customer_details?.email;

    if (
      session.status !== "complete" ||
      session.mode !== "subscription" ||
      !stripeCustomerId ||
      !email ||
      !isBillingPlanId(session.metadata?.plan_id)
    ) {
      return null;
    }

    return {
      email: normalizeEmail(email),
      name: session.customer_details?.name?.trim() || null,
      customerId: stripeCustomerId,
      planId: session.metadata.plan_id,
    };
  } catch {
    return null;
  }
}

async function linkCustomer(customer: string, user: User) {
  const admin = getSupabaseAdmin();
  // Claim only an unlinked customer or the current user's existing link.
  const { data, error } = await admin
    .from("stripe_customers")
    .update({ user_id: user.id, updated_at: new Date().toISOString() })
    .eq("stripe_customer_id", customer)
    .or(`user_id.is.null,user_id.eq.${user.id}`)
    .select("stripe_customer_id")
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) throw new Error("This subscription could not be linked to this account.");
}

export async function linkCheckoutToUser(sessionId: string, user: User) {
  if (!sessionId.startsWith("cs_") || !userHasEmail(user)) {
    throw new Error("An account email and valid Checkout session are required.");
  }

  const stripe = getStripe();
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  const stripeCustomerId = customerId(session.customer);
  const subscriptionId = typeof session.subscription === "string"
    ? session.subscription
    : session.subscription?.id;
  const checkoutEmail = session.customer_details?.email;

  if (
    session.status !== "complete" ||
    session.mode !== "subscription" ||
    !stripeCustomerId ||
    !subscriptionId ||
    !checkoutEmail ||
    (session.client_reference_id && session.client_reference_id !== user.id) ||
    !isBillingPlanId(session.metadata?.plan_id) ||
    normalizeEmail(checkoutEmail) !== normalizeEmail(user.email || "")
  ) {
    throw new Error("The account email does not match this subscription.");
  }

  await syncCompletedCheckout(session);
  await linkCustomer(stripeCustomerId, user);
  await safeSyncMailchimpSubscriberForUserId(user.id);
}

export async function linkCustomersForUser(user: User) {
  if (!userHasEmail(user) || !user.email) return 0;

  const admin = getSupabaseAdmin();
  const { data: customers, error } = await admin
    .from("stripe_customers")
    .select("stripe_customer_id, user_id")
    .eq("email", normalizeEmail(user.email));

  if (error) throw new Error(error.message);
  let linked = 0;

  for (const customer of customers || []) {
    if (customer.user_id && customer.user_id !== user.id) continue;

    const { data: activeSubscriptions, error: subscriptionError } = await admin
      .from("stripe_subscriptions")
      .select("stripe_subscription_id")
      .eq("stripe_customer_id", customer.stripe_customer_id)
      .eq("access_status", "active")
      .limit(1);

    if (subscriptionError) throw new Error(subscriptionError.message);
    if (!activeSubscriptions?.length) continue;
    await linkCustomer(customer.stripe_customer_id, user);
    linked += 1;
  }

  if (linked > 0) await safeSyncMailchimpSubscriberForUserId(user.id);

  return linked;
}
