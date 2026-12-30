import Stripe from "stripe";

const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/$/, "");

if (!secretKey) {
  throw new Error("Add STRIPE_SECRET_KEY to .env.local before running this setup.");
}

const stripeMode = /^(sk|rk)_live_/.test(secretKey) ? "live" : "test";

if (stripeMode === "live") {
  const productionUrl = new URL(siteUrl);
  if (productionUrl.protocol !== "https:" || ["localhost", "127.0.0.1"].includes(productionUrl.hostname)) {
    throw new Error("Live Stripe setup requires NEXT_PUBLIC_SITE_URL to be the HTTPS production origin.");
  }
}

const stripe = new Stripe(secretKey, {
  appInfo: { name: "LotterySoup Setup", version: "1.0.0" },
});

const webhookUrl = `${siteUrl}/api/stripe/webhook`;
const webhookEvents = [
  "checkout.session.completed",
  "checkout.session.expired",
  "customer.updated",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "customer.subscription.trial_will_end",
  "invoice.paid",
  "invoice.payment_failed",
  "invoice.payment_action_required",
  "invoice.marked_uncollectible",
];

// Stripe Managed Payments requires an eligible product tax code. LotterySoup is
// a recurring, view-only digital periodical, so this is the closest supported
// category. Confirm the final classification with the business's tax adviser.
const productDefinition = {
  name: "LotterySoup Membership",
  description: "Daily Powerball and Mega Millions results, trends, news, and subscriber updates.",
  tax_code: "txcd_10303002",
  metadata: { application: "lotterysoup" },
};

const products = await stripe.products.list({ active: true, limit: 100 });
let product = products.data.find((item) => item.metadata.application === "lotterysoup");

if (!product) {
  product = await stripe.products.create(productDefinition);
} else {
  // Also repairs products created before Managed Payments required tax codes.
  product = await stripe.products.update(product.id, productDefinition);
}

const desiredPrices = [
  { env: "STRIPE_PRICE_WEEKLY", amount: 100, interval: "week", nickname: "Weekly" },
  { env: "STRIPE_PRICE_MONTHLY", amount: 400, interval: "month", nickname: "Monthly" },
  { env: "STRIPE_PRICE_ANNUAL", amount: 5000, interval: "year", nickname: "Annual" },
];

const existingPrices = await stripe.prices.list({ product: product.id, active: true, limit: 100 });
const priceOutput = {};

for (const desired of desiredPrices) {
  let price = existingPrices.data.find((item) =>
    item.currency === "usd" &&
    item.unit_amount === desired.amount &&
    item.recurring?.interval === desired.interval,
  );

  if (!price) {
    price = await stripe.prices.create({
      product: product.id,
      currency: "usd",
      unit_amount: desired.amount,
      nickname: `${desired.nickname} LotterySoup membership`,
      recurring: { interval: desired.interval },
      metadata: { application: "lotterysoup", plan: desired.nickname.toLowerCase() },
    });
  }

  priceOutput[desired.env] = price.id;
}

const webhookEndpoints = await stripe.webhookEndpoints.list({ limit: 100 });
let webhook = webhookEndpoints.data.find((item) =>
  item.metadata.application === "lotterysoup" || item.url === webhookUrl,
);
let webhookSecret = null;
const webhookParams = {
  url: webhookUrl,
  description: "LotterySoup production billing synchronization",
  enabled_events: webhookEvents,
  metadata: { application: "lotterysoup" },
};

if (webhook) {
  webhook = await stripe.webhookEndpoints.update(webhook.id, webhookParams);
} else {
  webhook = await stripe.webhookEndpoints.create(webhookParams);
  webhookSecret = webhook.secret;
}

console.log(`Stripe ${stripeMode} configuration is ready. Add these values to .env.local and Vercel:\n`);
for (const [key, value] of Object.entries(priceOutput)) console.log(`${key}=${value}`);
console.log(`# Webhook endpoint: ${webhook.id}`);
if (webhookSecret) {
  console.log(`STRIPE_WEBHOOK_SECRET=${webhookSecret}`);
} else {
  console.log("# Existing webhook reused. Reveal its signing secret in Stripe Workbench, then set STRIPE_WEBHOOK_SECRET.");
}
