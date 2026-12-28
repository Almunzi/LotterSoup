// Run with node --test tests/daily-tickets.test.cjs (Node 24).
// The test process never uses a network endpoint or real credentials.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const { registerHooks } = require("node:module");
registerHooks({
  resolve(name, context, next) {
    if (name === "server-only") return { shortCircuit: true, url: "node:events" };
    return next(name, context);
  },
});
require.extensions[".ts"] = (mod, filename) => mod._compile(ts.transpileModule(
  fs.readFileSync(filename, "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } },
).outputText, filename);
Object.assign(process.env, {
  MAILCHIMP_API_KEY: "fixture-us12", MAILCHIMP_AUDIENCE_ID: "qa",
  MAILCHIMP_SERVER_PREFIX: "us12", MAILCHIMP_NEW_MEMBER_STATUS: "pending",
});
const { inTicketWindow, ticketFile, renderTickets, deliverTickets } = require("../lib/mailchimp/daily-tickets.ts");
const { POST } = require("../app/api/mailchimp/daily-tickets/route.ts");
const { syncMailchimpCampaignArchive } = require("../lib/mailchimp/archive.ts");
const { syncMailchimpSubscriberForUserId } = require("../lib/mailchimp/subscribers.ts");
const admin = require("../lib/billing/supabase-admin.ts");
const access = require("../lib/billing/access.ts");
const root = "https://mcusercontent.com/abc/images/";
const sample = root + "6aa0805e-fd56-0610-6cf0-3992e138b83b.jpg";
const photo = root + "12345.png";
const html = '<img src="' + sample + '"><img src="' + sample + '">*|UNSUB|*';
const day = "2026-12-29";
const file = { name: "tickets-" + day + ".png", type: "image", full_size_url: photo,
  created_at: "2026-12-29T02:00Z", size: 1000 };
const audience = { list_id: "qa", recipient_count: 1, segment_opts: {
  saved_segment_id: 43808, conditions: [{ field: "static_segment", op: "static_is", value: 43808 }],
} };
const original = { status: "save", type: "regular", recipients: audience, settings: {
  subject_line: "Your daily lottery line up", template_id: 10000232, reply_to: "qa@example.com",
} };

test("New York dates, daylight saving and 30 minute cutoff", () => {
  for (const [instant, expected] of [
    ["2026-12-29T09:00Z", true], ["2026-12-29T09:29Z", true], ["2026-12-29T09:30Z", false],
    ["2026-12-29T08:00Z", false], ["2027-03-14T08:00Z", true], ["2027-11-07T09:00Z", true],
    ["2027-07-01T08:00Z", true], ["2027-07-01T09:00Z", false],
  ]) assert.equal(inTicketWindow(instant.slice(0, 10), new Date(instant)), expected);
  assert.equal(inTicketWindow(day, new Date("2026-12-30T09:05Z")), false);
});
test("one fresh, exactly dated image only", () => {
  assert.equal(ticketFile([file], day), file);
  assert.equal(ticketFile([file,file], day), null);
  for (const change of [{ name: "tickets-2026-12-28.jpg" }, { name: "other.jpg" },
    { created_at: "2026-12-27T23:00Z" }, { created_at: "2026-12-29T09:01Z" }, { size: 0 },
    { size: 11000000 }, { type: "pdf" }]) assert.equal(ticketFile([{ ...file, ...change }], day), null);
  assert.equal(renderTickets(html, photo), html.replaceAll(sample, photo));
  assert.throws(() => renderTickets(html, sample));
  assert.throws(() => renderTickets(html, "https://example.com/upload.jpg"));
  assert.throws(() => renderTickets(html.replace(sample, photo), photo));
});
test("invalid credentials never start a job", async () => {
  assert.equal((await POST(new Request("https://example.com", {method:"POST"}))).status, 401);
});

async function simulate(t, opts = {}) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(day + "T09:00Z") });
  const writes = [], records = [];
  let saved, body, lookups = 0, checks = 0;
  const members = (opts.empty ? [] : [{ id: "reader", status: "subscribed" }])
    .concat([{ id: "pending", status: "pending" }, { id: "former", status: "unsubscribed" }]);
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    if (url === photo) return new Response(Buffer.from(opts.bad ? "00" : "89504e470d0a1a0a", "hex"), { headers: { "content-type": "image/png" } });
    const path = new URL(url).pathname.slice(4);
    if (init.method) writes.push(init.method + " " + path);
    if (path === "/campaigns/08ceba9f7f") return Response.json(original);
    if (path === "/campaigns/08ceba9f7f/content") return Response.json({ html });
    if (path === "/file-manager/files") return Response.json({ files: opts.missing ? [] : [file] });
    if (path === "/lists/qa/segments/43808") return Response.json({ name: "LotterySoup Access Active", type: "static" });
    if (path.endsWith("/members")) return Response.json({ members, total_items: members.length });
    if (path === "/campaigns") {
      const request = JSON.parse(init.body);
      assert.equal(request.recipients.segment_opts.saved_segment_id, 43808);
      assert.equal(request.settings.template_id, undefined);
      assert.equal(request.settings.subject_line, "Your daily lottery line up — Dec 29, 2026");
      if (opts.oldSubject) request.settings.subject_line = original.settings.subject_line;
      saved = { ...request, id: "draft", status: "save", content_type: opts.overwrite ? "template" : "html",
        recipients: opts.broad ? { list_id: "qa", recipient_count: 1 } : audience };
      return Response.json(saved);
    }
    if (path === "/campaigns/draft") return Response.json(saved);
    if (path.endsWith("/send-checklist")) return Response.json({ is_ready: !opts.block });
    if (path === "/campaigns/draft/content") {
      if (init.body) body = JSON.parse(init.body);
      assert.ok(!body.html.includes(sample));
      return Response.json(opts.blank ? {} : opts.stale ? { html } : body);
    }
    if (path.endsWith("/actions/send")) {
      assert.equal(records.at(-1).status, "sending");
      if (opts.timeout) throw Error("timeout");
      return new Response(null, { status: 204 });
    }
    throw Error("Unexpected request " + path);
  });
  const task = deliverTickets({
    day, preview: !!opts.preview,
    record: async values => {
      if (values.image_sha256 && opts.reused) throw Error("duplicate_photo");
      records.push(values);
    },
    eligible: async () => new Set(++lookups === 2 && opts.cancel ? [] : ["reader"]),
    enabled: async () => !(++checks === 2 && opts.pause),
  });
  if (opts.reject) await assert.rejects(task, opts.reject);
  else await task;
  assert.equal(writes.filter(w => w.endsWith("/actions/send")).length, opts.send ? 1 : 0);
  if (opts.readOnly) assert.deepEqual(writes, []);
  if (opts.state) assert.equal(records.at(-1).status, opts.state);
}
for (const [name, options] of Object.entries({
  ready: { send: true, state: "accepted" }, preview: { preview:true, readOnly:true, state:"checked" },
  empty: { empty:true, readOnly:true, state:"skipped" }, missing: { missing:true, readOnly:true, state:"skipped" },
  duplicate: { reused:true, readOnly:true, reject:/duplicate_photo/ },
  invalidPhoto: { bad:true, readOnly:true, reject:/invalid_photo/ },
  oldSubject: { oldSubject:true, reject:/invalid_content/ },
  templateOverwrite: { overwrite:true, reject:/invalid_content/ },
  missingHtml: { blank:true, reject:/invalid_content/ },
  cancellation: { cancel:true, reject:/audience_changed/ }, paused: { pause:true, reject:/send_closed/ },
  unfiltered: { broad:true, reject:/unsafe_audience/ }, stale: { stale:true, reject:/invalid_content/ },
  checklist: { block:true, reject:/invalid_content/ }, timeout: { timeout:true, reject:/timeout/, send:true, state:"sending" },
})) test(name, t => simulate(t, options));

test("ticket campaigns stay out of the newsletter archive", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ campaigns: [
    { settings: { title: "SpotMe20 Daily Tickets " + day } },
    { settings: { template_id: 10000232 } },
    { settings: { subject_line: "Your daily lottery line up" } },
    { settings: { subject_line: "Your daily lottery line up — Dec 29, 2026" } },
  ] }));
  assert.equal((await syncMailchimpCampaignArchive()).available, 0);
});
test("daily mode suppresses legacy signup trigger, keeps access tag", async t => {
  let tags;
  t.mock.method(admin, "getSupabaseAdmin", () => ({
    auth: { admin: { getUserById: async () => ({ data:{ user:{email:"qa@example.com"} } }) } },
    from: () => ({ select(){return this},eq(){return this}, single:async()=>({data:{enabled:true}}),upsert:async()=>({}) }),
  }));
  t.mock.method(access,"getSubscriptionAccountForUser",async()=>({allowed:true,status:"active",planId:"weekly"}));
  t.mock.method(globalThis,"fetch",async(url, init)=>{
    if (url.endsWith("/tags")) tags=JSON.parse(init.body).tags;
    return Response.json({status:"subscribed",id:"reader"});
  });
  assert.equal((await syncMailchimpSubscriberForUserId("reader")).outcome, "synced");
  assert.ok(!tags.some(t=>t.name==="LotterySoup Customer"));
  assert.ok(tags.some(t=>t.name==="LotterySoup Access Active" && t.status==="active"));
});

test("one-use job token and preview mode come from the database", async t => {
  const token = "12345678-1234-1234-1234-123456789abc";
  const job = {delivery_day: day, preview: true, status: "queued", request_token:token};
  t.mock.method(admin,"getSupabaseAdmin",()=>({
    from(table) {
      assert.equal(table,"daily_ticket_runs");
      const filters = {};
      let change;
      return {
        update(v) {change = v; return this},
        eq(k,v) {filters[k]=v;return this},
        gte(k,v) {assert.equal(k,"requested_at");assert.ok(Date.parse(v) < Date.now());return this},
        select() {return this},
        async maybeSingle() {
          if (filters.request_token !== token || filters.status !== job.status) return {data:null};
          Object.assign(job,change);
          return {data:job};
        },
        async single() {
          assert.equal(filters.request_token,token);
          Object.assign(job,change);
          return {data:job};
        },
      };
    },
    rpc(name) {
      assert.equal(name,"daily_ticket_members");
      return {order(){return this},range:async()=>({data:[{member_hash:"reader"}]})};
    },
  }));
  t.mock.method(globalThis,"fetch",async (url,init)=>{
    assert.ok(!init.method || init.method==="GET");
    const path = new URL(url).pathname;
    if (path.endsWith("/members")) return Response.json({members:[{id:"reader",status:"subscribed"}],total_items:1});
    if (path.endsWith("/43808")) return Response.json({name:"LotterySoup Access Active",type:"static"});
    if (path.endsWith("/content")) return Response.json({html});
    if (path.endsWith("/files")) return Response.json({files:[]});
    if (path.endsWith("/08ceba9f7f")) return Response.json(original);
    throw Error("unexpected network call");
  });
  const submit=()=>POST(new Request("https://example.com",{
    method:"POST", headers:{authorization:"Bearer "+token}, body:'{"preview":false}'
  }));
  const results=await Promise.all([submit(),submit()]);
  assert.deepEqual(results.map(r=>r.status).sort(),[204,401]);
  assert.equal(job.status,"checked");
  assert.equal(job.recipient_count,1);
  assert.equal(job.reason,"missing_or_ambiguous_photo");
});
