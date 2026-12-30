// Only Stripe's local signature helpers run. Network methods are replaced by fixtures.
const { test } = require("node:test");
const assert = require("node:assert/strict");
require("./register-ts.cjs");
const stripe = require("../lib/billing/stripe.ts");
const session = require("../lib/auth/session.ts");
const supabase = require("../lib/supabase/server.ts");
const admin = require("../lib/billing/supabase-admin.ts");
const { getSubscriptionAccessForUser } = require("../lib/billing/access.ts");
const checkout = require("../app/api/stripe/checkout/route.ts");
const webhook = require("../app/api/stripe/webhook/route.ts");
const portal = require("../app/api/stripe/portal/route.ts");
const signup = require("../app/auth/signup/route.ts");
const { billingPlans, isBillingPlanId } = require("../lib/billing/plans.ts");
const { safeInternalPath } = require("../lib/auth/validation.ts");

test("configured plans and internal redirects", () => {
  assert.deepEqual(
    Object.values(billingPlans).map((p) => p.price),
    ["$1", "$4", "$50"],
  );
  assert.equal(isBillingPlanId("constructor"), false);
  assert.equal(safeInternalPath("/account"), "/account");
  for (const path of ["//example.test", "/\\example.test", "/\n/example.test"])
    assert.equal(safeInternalPath(path), "/app");
});

function fixtures(t) {
  const site = "https://site.example";
  Object.assign(process.env, {
    STRIPE_PRICE_MONTHLY: "price_month",
    STRIPE_SECRET_KEY: "sk_test_fixture",
    STRIPE_WEBHOOK_SECRET: "whsec_fixture",
    NEXT_PUBLIC_SITE_URL: site,
    VERCEL_ENV: "preview",
  });
  const member = {
    id: "abababab-1111-4111-8111-000000000001",
    email: "member@example.test",
    email_confirmed_at: "2026-01-01",
  };
  const customer = { id: "cus_test", email: member.email, name: "Member" };
  const order = {
    id: "cs_test_fixture",
    mode: "subscription",
    status: "complete",
    customer: customer.id,
    customer_details: customer,
    metadata: { plan_id: "monthly" },
    subscription: "sub_test",
    payment_status: "no_payment_required",
  };
  const sub = {
    id: order.subscription,
    customer: customer.id,
    status: "trialing",
    livemode: false,
    metadata: order.metadata,
    items: {
      data: [{ price: { id: "price_month" }, current_period_end: Math.floor(Date.now() / 1000) + 86400 }],
    },
  };
  const tables = {
    stripe_checkout_sessions: [],
    stripe_subscriptions: [],
    stripe_customers: [],
    stripe_webhook_events: [],
  };
  t.mock.method(admin, "getSupabaseAdmin", () => ({
    from(table) {
      const rows = tables[table];
      assert(rows, table);
      let selected = rows,
        change;
      const read = () => {
        if (change) selected.forEach((row) => Object.assign(row, change));
        return selected;
      };
      return {
        async upsert(row, { onConflict: key }) {
          const prior = rows.find((r) => r[key] === row[key]);
          if (prior) Object.assign(prior, row);
          else rows.push({ ...row });
          return {};
        },
        update(values) {
          change = values;
          return this;
        },
        select() {
          return this;
        },
        eq(k, v) {
          selected = selected.filter((row) => row[k] === v);
          return this;
        },
        in(k, values) {
          selected = selected.filter((row) => values.includes(row[k]));
          return this;
        },
        or() {
          selected = selected.filter((row) => !row.user_id || row.user_id === change.user_id);
          return this;
        },
        order() {
          return this;
        },
        async maybeSingle() {
          return { data: read()[0] || null };
        },
        then(resolve) {
          resolve({ data: read() });
        },
      };
    },
  }));
  let user = null,
    checkoutParams,
    portalCalls = 0;
  t.mock.method(session, "getFreshAuthenticatedUser", async () => user);
  t.mock.method(supabase, "createSupabaseServerClient", async () => ({
    auth: {
      signUp: async ({ email }) => {
        assert.equal(email, member.email);
        return { data: { user: member, session: {} } };
      },
    },
  }));
  const webhooks = new (require("stripe"))("sk_test_fixture").webhooks;
  t.mock.method(stripe, "getStripe", () => ({
    webhooks,
    customers: { retrieve: async () => customer },
    subscriptions: { retrieve: async () => sub },
    checkout: {
      sessions: {
        retrieve: async () => order,
        create: async (params) => {
          checkoutParams = params;
          return { url: "https://checkout.example/test" };
        },
      },
    },
    billingPortal: {
      sessions: {
        create: async ({ customer: id }) => {
          portalCalls++;
          assert.equal(id, customer.id);
          return { url: "https://portal.example/test" };
        },
      },
    },
  }));
  const submit = async (route, fields) => {
    const response = await route.POST(
      new Request(site + "/", {
        method: "POST",
        headers: { origin: site },
        body: new URLSearchParams(fields),
      }),
    );
    assert.equal(response.status, 303);
    return response.headers.get("location");
  };
  const event = async (type, object, id = "evt_test", secret = process.env.STRIPE_WEBHOOK_SECRET) => {
    const payload = JSON.stringify({ id, type, livemode: false, data: { object } });
    const signature = webhooks.generateTestHeaderString({ payload, secret });
    return webhook.POST(
      new Request(site + "/api/stripe/webhook", {
        method: "POST",
        headers: { "stripe-signature": signature },
        body: payload,
      }),
    );
  };
  return {
    event,
    submit,
    member,
    site,
    order,
    sub,
    tables,
    login: (value) => {
      user = value;
    },
    params: () => checkoutParams,
    count: () => portalCalls,
  };
}

test("monthly checkout, signed webhook, retry, signup, account billing and cancellation", async (t) => {
  const f = fixtures(t);
  assert.equal(await f.submit(checkout, { plan: "monthly" }), "https://checkout.example/test");
  assert.deepEqual(f.params().line_items, [{ price: "price_month", quantity: 1 }]);
  assert.equal(f.params().subscription_data.trial_period_days, 7);
  assert.equal((await f.event("checkout.session.completed", f.order)).status, 200);
  assert.equal((await (await f.event("checkout.session.completed", f.order)).json()).duplicate, true);
  assert.equal(f.tables.stripe_subscriptions.length, 1);
  const allowed = async () => (await getSubscriptionAccessForUser(f.member.id)).allowed;
  assert.equal(await allowed(), false);
  const fields = { session_id: f.order.id };
  const password = "Temporary1234";
  assert.equal(
    await f.submit(signup, { ...fields, name: "Member", password, confirm_password: password }),
    f.site + "/app",
  );
  assert.equal(await allowed(), true);
  assert.equal(await f.submit(portal, fields), f.site + "/login");
  f.login({ ...f.member, id: "other" });
  assert.match(await f.submit(portal, fields), /error\?reason=session$/);
  assert.equal(f.count(), 0);
  f.login(f.member);
  assert.equal(await f.submit(portal, fields), "https://portal.example/test");
  assert.equal(f.count(), 1);
  assert.match(await f.submit(checkout, { plan: "monthly" }), /account\?reason=active$/);
  f.sub.status = "canceled";
  assert.equal((await f.event("customer.subscription.deleted", f.sub, "evt_end")).status, 200);
  assert.equal(await allowed(), false);
});

test("invalid webhook rejected and expired checkout never grants access", async (t) => {
  const f = fixtures(t);
  assert.equal((await f.event("checkout.session.completed", f.order, "evt_bad", "whsec_other")).status, 400);
  assert.equal(f.tables.stripe_webhook_events.length, 0);
  const expired = {
    ...f.order,
    status: "expired",
    subscription: null,
    customer: null,
    customer_details: null,
    payment_status: "unpaid",
  };
  assert.equal((await f.event("checkout.session.expired", expired)).status, 200);
  assert.equal(f.tables.stripe_checkout_sessions[0].status, "expired");
  assert.equal(f.tables.stripe_subscriptions.length, 0);
});
