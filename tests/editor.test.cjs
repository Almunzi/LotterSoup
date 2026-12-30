const { test } = require("node:test");
const assert = require("node:assert/strict");
require("./register-ts.cjs");
const server = require("../admin/server.ts");
const db = require("../lib/billing/supabase-admin.ts");
const { POST } = require("../app/api/admin/route.ts");
const { templateBody, prepareFile } = require("../admin/upload.ts");

const id = "12345678-aaaa-bbbb-cccc-123456789012";
const version = "2026-12-29T10:00:00.125Z";
const body = '<section data-edition="rich"><h2>News</h2><p><strong>Today</strong></p></section>';
const write = { title: "New issue", excerpt: "Intro", body };

async function request(action, fields = {}, origin = "https://example.org") {
  const form = new FormData();
  form.set("action", action);
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return POST(
    new Request("https://example.org/api/admin", { method: "POST", headers: { origin }, body: form }),
  );
}

function fixture(t, published = false) {
  t.mock.method(server, "publisher", async () => ({ id: "user" }));
  const row = { id, updated_at: version, block_path: "/old.webp", source: "admin", is_published: published };
  const operations = { row, removed: [], filters: null, changes: null };
  t.mock.method(db, "getSupabaseAdmin", () => ({
    storage: {
      from() {
        return { remove: async (paths) => operations.removed.push(...paths) };
      },
    },
    from() {
      const filters = {};
      return {
        select() {
          return this;
        },
        eq(key, value) {
          filters[key] = value;
          return this;
        },
        match(next) {
          Object.assign(filters, next);
          operations.filters = next;
          return this;
        },
        update(changes) {
          operations.changes = changes;
          return this;
        },
        insert(changes) {
          operations.changes = changes;
          return { error: null };
        },
        maybeSingle: async () => ({
          data: Object.entries(filters).every(([k, v]) => row[k] === v) ? row : null,
          error: null,
        }),
      };
    },
  }));
  return operations;
}

test("publisher and origin required for previews, recovery and saves", async (t) => {
  const auth = t.mock.method(server, "publisher", async () => null);
  for (const action of ["review", "restore", "write", "edit"]) {
    assert.equal((await request(action, write)).status, 403);
    assert.equal((await request(action, write, "https://outside.example.org")).status, 403);
  }
  assert.equal(auth.mock.callCount(), 4);
});

test("reuse keeps table layout, removes stale artwork and email-only markers", async () => {
  const html = templateBody(
    '<table><tr><td>*|IFNOT:ARCHIVE_PAGE|*News*|END:IF|*<img src="https://example.org/old.jpg" /></td></tr></table>',
  );
  assert.equal(html, "<table><tr><td>News</td></tr></table>");
  await prepareFile(new File([html], "news.html"), false);
  assert.equal(templateBody(body), body);
});

test("preview, restore and draft storage use sanitized HTML, draft cannot publish itself", async (t) => {
  const db = fixture(t);
  const fields = { ...write, body: body + "<script>bad()</script>", published: "1" };
  for (const action of ["review", "restore"]) {
    assert.deepEqual(await (await request(action, fields)).json(), { html: body });
    assert.equal(db.changes, null);
  }
  for (const bad of [
    "<p>&nbsp;&#8203;</p>",
    "<p>*|UNSUB|*</p>",
    "<script>bad()</script>",
    "x".repeat(500001),
  ]) {
    assert.equal((await request("write", { ...write, body: bad })).status, 400);
  }
  assert.equal((await request("write", fields)).status, 200);
  assert.equal(db.changes.content_html, body);
  assert.equal(db.changes.is_published, false);
  assert.match(db.changes.upload_hash, /^[a-f0-9]{64}$/);
});

test("corrections retain the original publication, image, URL and reminder", async (t) => {
  const db = fixture(t, true);
  const form = { id, version, ...write, published: "1" };
  assert.equal((await request("edit", form)).status, 200);
  assert.deepEqual(db.filters, { id, updated_at: version, is_published: true, source: "admin" });
  assert.deepEqual(Object.keys(db.changes).sort(), [
    "content_html",
    "excerpt",
    "title",
    "updated_at",
    "upload_hash",
  ]);
  assert.deepEqual(db.removed, []);
  assert.equal((await request("edit", { ...form, remove: "1" })).status, 200);
  assert.deepEqual(db.removed, ["old.webp"]);
});

test("stale, wrong-state and imported issues cannot be overwritten", async (t) => {
  const db = fixture(t, true);
  for (const action of ["discard", "publish", "remove", "edit"])
    assert.equal((await request(action, { id, version, ...write })).status, 409);
  db.row.source = "mailchimp";
  assert.equal((await request("edit", { id, version, ...write, published: "1" })).status, 409);
  db.row.source = "admin";
  db.row.updated_at = new Date().toISOString();
  assert.equal((await request("edit", { id, version, ...write, published: "1" })).status, 409);
  assert.equal(db.changes, null);
  assert.deepEqual(db.removed, []);
});
