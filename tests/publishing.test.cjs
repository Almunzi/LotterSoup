// The test process never uses a network endpoint or real credentials.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
require("./register-ts.cjs");
const { prepareFile } = require("../admin/upload.ts");
const { formatIssueDate } = require("../lib/content/issues.ts");
test("daily issues follow Eastern time while archived campaign dates remain unchanged", () => {
  const publishedAt = "2027-01-01T02:30:00Z";
  assert.equal(formatIssueDate({ source: "admin", publishedAt }), "December 31, 2026");
  assert.equal(formatIssueDate({ source: "mailchimp", publishedAt }), "January 1, 2027");
  assert.equal(formatIssueDate({ source: "admin", publishedAt: "2027-06-01T04:00:00Z" }), "June 1, 2027");
});
const { validDevice } = require("../lib/push.ts");
const { sameOrigin } = require("../admin/server.ts");
const { POST } = require("../app/api/push/dispatch/route.ts");
const access = require("../lib/billing/access.ts");
const db = require("../lib/billing/supabase-admin.ts");
const webpush = require("web-push");
const device = {
  endpoint: "https://fcm.googleapis.com/fcm/send/fixture",
  keys: { auth: "a".repeat(22), p256dh: "a".repeat(87) },
};
test("HTML is sanitized and cannot be submitted as an image block", async () => {
  const file = new File(["<script>alert(1)</script><h2 onclick='bad()'>Weekly</h2>"], "newsletter.html");
  assert.equal((await prepareFile(file, false)).html, "<h2>Weekly</h2>");
  await assert.rejects(prepareFile(file, true));
  for (const tag of ['<img src="file.jpg">', "<script>alert()</script>", "<p>*|UNSUB|*</p>"])
    await assert.rejects(prepareFile(new File([tag], "issue.html"), false));
});
test("image validation decodes, normalizes and fingerprints", async () => {
  const upload = (x) => prepareFile(new File([x], "test.png", { type: "image/png" }), true);
  await assert.rejects(upload("text"));
  await assert.rejects(upload(Buffer.alloc(4000001)));
  const bytes = fs.readFileSync("public/mega-millions-card.png");
  const result = await upload(bytes);
  assert.equal(result.data.toString("ascii", 8, 12), "WEBP");
  assert.equal(result.hash, (await upload(bytes)).hash);
  assert.equal(result.width, 300);
});
test("only same-origin forms and recognized Web Push providers", () => {
  assert.equal(
    sameOrigin(new Request("https://example.com", { headers: { origin: "https://example.com" } })),
    true,
  );
  assert.equal(
    sameOrigin(new Request("https://example.com", { headers: { origin: "https://outside.example.com" } })),
    false,
  );
  assert.equal(sameOrigin(new Request("https://example.com")), false);
  assert.equal(validDevice(device), true);
  for (const endpoint of [
    "https://example.com/x",
    "http://fcm.googleapis.com/x",
    "https://fcm.googleapis.com.example.org/x",
    "https://127.0.0.1/x",
  ])
    assert.equal(validDevice({ ...device, endpoint }), false);
});
test("a stale or test-mode paid record cannot unlock live content", async (t) => {
  process.env.STRIPE_SECRET_KEY = "sk_live_fixture";
  let row = {
    access_status: "active",
    stripe_status: "active",
    livemode: true,
    current_period_end: "2099-01-01T00:00:00Z",
  };
  t.mock.method(db, "getSupabaseAdmin", () => ({
    from() {
      return this;
    },
    select() {
      return this;
    },
    in() {
      return this;
    },
    order: async () => ({ data: [row] }),
    eq: async () => ({ data: [{ stripe_customer_id: "fixture" }] }),
  }));
  const allowed = async () => (await access.getSubscriptionAccessForUser("u")).allowed;
  assert.equal(await allowed(), true);
  row.livemode = false;
  assert.equal(await allowed(), false);
  delete process.env.STRIPE_SECRET_KEY;
  assert.equal(await allowed(), false);
  process.env.STRIPE_SECRET_KEY = "sk_live_fixture";
  row.livemode = true;
  row.current_period_end = "2020-01-01";
  assert.equal(await allowed(), false);
});
for (const scenario of ["valid", "expired", "gone", "retry", "revoked", "yesterday"])
  test("notification batch " + scenario, async (t) => {
    const token = "11111111-1111-4111-9111-111111111111";
    const issue = {
      id: "i",
      alert_day:
        scenario === "yesterday"
          ? "2020-01-01"
          : new Intl.DateTimeFormat("sv-SE", { timeZone: "America/New_York" }).format(new Date()),
      published_at: "2026-09-10T12:00:00Z",
    };
    const registered = { user_id: "u", registered_at: "2026-09-01T00:00:00Z", ...device };
    let claimed = false,
      sends = 0;
    const deleted = [];
    const key = webpush.generateVAPIDKeys();
    t.mock.method(db, "getSupabaseAdmin", () => ({
      from(table) {
        let removing = false,
          filters = {};
        return {
          update() {
            return this;
          },
          is() {
            return this;
          },
          gt() {
            return this;
          },
          eq(k, v) {
            filters[k] = v;
            return this;
          },
          in() {
            return this;
          },
          delete() {
            removing = true;
            return this;
          },
          then(resolve) {
            if (removing) deleted.push(table);
            resolve({});
          },
          select() {
            if (table !== "push_queue") return this;
            if (claimed || filters.batch !== token) return { data: [] };
            claimed = true;
            return { data: [{ issue_id: "i", device_id: "d" }] };
          },
          lte: async () => ({ data: [issue] }),
          maybeSingle: async () => ({
            data:
              table === "push_identity"
                ? { public_key: key.publicKey, private_key: key.privateKey }
                : scenario === "revoked"
                  ? null
                  : registered,
          }),
        };
      },
    }));
    t.mock.method(access, "getSubscriptionAccessForUser", async () => ({ allowed: scenario !== "expired" }));
    t.mock.method(webpush, "sendNotification", async (_, payload) => {
      sends++;
      assert.deepEqual(JSON.parse(payload), { id: issue.alert_day, url: "/app/issues/latest" });
      if (scenario === "gone" || scenario === "retry") throw { statusCode: scenario === "gone" ? 410 : 503 };
    });
    const send = async (tk) =>
      (await POST(new Request("https://example.test", { headers: { authorization: "Bearer " + tk } })))
        .status;
    assert.equal(await send("bad"), 401);
    assert.equal(await send(token), scenario === "retry" ? 503 : 204);
    assert.equal(await send(token), 401);
    assert.equal(sends, ["revoked", "expired", "yesterday"].includes(scenario) ? 0 : 1);
    assert.equal(deleted.includes("push_devices"), scenario === "gone");
    assert.equal(deleted.includes("push_queue"), scenario !== "retry");
  });
