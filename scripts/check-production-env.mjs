const required = [
  "NEXT_PUBLIC_SITE_URL",
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "STRIPE_PRICE_WEEKLY",
  "STRIPE_PRICE_MONTHLY",
  "STRIPE_PRICE_ANNUAL",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_URL",
  "SUPABASE_SECRET_KEY",
];

const errors = [];

function value(name) {
  return process.env[name]?.trim() || "";
}

function expect(name, condition, message) {
  if (value(name) && !condition(value(name))) errors.push(`${name}: ${message}`);
}

for (const name of required) {
  if (!value(name) || /replace[_-]?me/i.test(value(name))) errors.push(`${name}: missing or still contains a placeholder`);
}

expect("NEXT_PUBLIC_SITE_URL", (item) => {
  try {
    const url = new URL(item);
    return url.protocol === "https:" && !url.pathname.replace(/\/$/, "");
  } catch {
    return false;
  }
}, "must be the HTTPS production origin without a path");
expect("STRIPE_SECRET_KEY", (item) => /^(sk|rk)_live_/.test(item), "must be a live Stripe secret or restricted key");
expect("STRIPE_WEBHOOK_SECRET", (item) => item.startsWith("whsec_"), "must be the production endpoint signing secret");
for (const name of ["STRIPE_PRICE_WEEKLY", "STRIPE_PRICE_MONTHLY", "STRIPE_PRICE_ANNUAL"]) {
  expect(name, (item) => item.startsWith("price_"), "must be a Stripe Price ID");
}
expect("NEXT_PUBLIC_SUPABASE_URL", (item) => /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(item), "must be the Supabase project URL");
expect("SUPABASE_URL", (item) => /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(item), "must be the Supabase project URL");
expect("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", (item) => item.startsWith("sb_publishable_") || item.startsWith("eyJ"), "must be the publishable/anon key");
expect("SUPABASE_SECRET_KEY", (item) => item.startsWith("sb_secret_") || item.startsWith("eyJ"), "must be the server-only secret/service-role key");

if (value("NEXT_PUBLIC_SUPABASE_URL") && value("SUPABASE_URL")
  && value("NEXT_PUBLIC_SUPABASE_URL").replace(/\/$/, "") !== value("SUPABASE_URL").replace(/\/$/, "")) {
  errors.push("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_URL must identify the same project");
}

if (errors.length) {
  console.error("LotterySoup production configuration is NOT ready:\n");
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

if (value("STRIPE_SECRET_KEY").startsWith("rk_live_")) {
  console.warn("Restricted key detected. Confirm Stripe checkout, customer, subscription and portal permissions before launch.");
}
console.log("Required environment variables passed format checks. Verify deployed credentials, prices, migrations and delivery separately.");
