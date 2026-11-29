import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { proxy, config } from "../proxy.js";

function token(pw) { return createHash("sha256").update("bloom-demo:" + pw).digest("hex"); }
function req(path, headers, host) { return new NextRequest("https://" + (host || "bloomivfcompanion.com") + path, { headers: headers || {} }); }
function testerToken(pw) { return createHash("sha256").update("bloom-tester:" + pw).digest("hex"); }
function basic(pw) { return "Basic " + Buffer.from("anyone:" + pw).toString("base64"); }
function passedThrough(res) { return res.status === 200 && res.headers.get("x-middleware-next") === "1"; }

afterEach(function () { delete process.env.DEMO_PASSWORD; delete process.env.TESTER_PASSWORD; delete process.env.APP_OPEN; delete process.env.PILOT_PASSWORD; });

test("runs on the homepage, the real app, the demo page, the pilot dashboard, Nora's APIs and the demo voice-over only", function () {
  assert.deepEqual(config.matcher, ["/", "/app", "/app/:path*", "/demo-7q4x", "/demo-7q4x/:path*", "/pilot", "/api/nora", "/api/ai", "/api/voice"]);
});

test("voice-over API needs the demo cookie; the native app's Bearer pass is for Nora only", async function () {
  process.env.DEMO_PASSWORD = "pw-123";
  assert.equal((await proxy(req("/api/voice?line=0123abcd"))).status, 401);
  assert.equal((await proxy(req("/api/voice", { authorization: "Bearer abc.def.ghi" }))).status, 401);
  assert.equal((await proxy(new NextRequest("https://bloom.test/api/voice", { method: "OPTIONS" }))).status, 401);
  assert.ok(passedThrough(await proxy(req("/api/voice", { cookie: "bloom_demo=" + token("pw-123") }))));
});

test("stays locked when DEMO_PASSWORD is not set", async function () {
  assert.equal((await proxy(req("/api/nora"))).status, 401);
  var page = await proxy(req("/demo-7q4x", { authorization: basic("") }));
  assert.equal(page.status, 401);
});

test("API needs the cookie; Basic auth is not enough", async function () {
  process.env.DEMO_PASSWORD = "pw-123";
  var res = await proxy(req("/api/nora", { authorization: basic("pw-123") }));
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: "Not authorized" });
  assert.ok(passedThrough(await proxy(req("/api/nora", { cookie: "bloom_demo=" + token("pw-123") }))));
  assert.equal((await proxy(req("/api/nora", { cookie: "bloom_demo=" + token("wrong") }))).status, 401);
});

test("API: Bearer requests and CORS preflights pass the gate (native app); the route verifies them", async function () {
  process.env.DEMO_PASSWORD = "pw-123";
  assert.ok(passedThrough(await proxy(req("/api/nora", { authorization: "Bearer abc.def.ghi" }))));
  assert.ok(passedThrough(await proxy(new NextRequest("https://bloom.test/api/nora", { method: "OPTIONS", headers: { origin: "capacitor://localhost" } }))));
  assert.equal((await proxy(req("/api/nora", { authorization: "Bearer " }))).status, 401, "empty Bearer");
  assert.equal((await proxy(req("/api/nora", { authorization: "Token abc" }))).status, 401);
  delete process.env.DEMO_PASSWORD;
  assert.ok(passedThrough(await proxy(req("/api/nora", { authorization: "Bearer abc.def.ghi" }))), "also without DEMO_PASSWORD");
});

test("page: a Bearer header does not open the demo page", async function () {
  process.env.DEMO_PASSWORD = "pw-123";
  assert.equal((await proxy(req("/demo-7q4x", { authorization: "Bearer abc.def.ghi" }))).status, 401);
});

test("page: wrong password prompts again, right password sets a secure httpOnly cookie", async function () {
  process.env.DEMO_PASSWORD = "pw-123";
  var denied = await proxy(req("/demo-7q4x", { authorization: basic("nope") }));
  assert.equal(denied.status, 401);
  assert.equal(denied.headers.get("www-authenticate"), null, "no browser pop-up: our own page asks");
  assert.match(await denied.text(), /<form method="post">[\s\S]*name="password"/);
  var ok = await proxy(req("/demo-7q4x", { authorization: basic("pw-123") }));
  assert.ok(passedThrough(ok));
  var cookie = ok.headers.get("set-cookie");
  assert.match(cookie, new RegExp("bloom_demo=" + token("pw-123")));
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /Secure/i);
  assert.match(cookie, /SameSite=lax/i);
});

test("the public website is never gated", async function () {
  assert.ok(passedThrough(await proxy(req("/"))));
  assert.ok(passedThrough(await proxy(req("/", {}, "www.bloomivfcompanion.com"))));
});

test("real app: locked without TESTER_PASSWORD, and the demo password does not open it", async function () {
  process.env.DEMO_PASSWORD = "pw-123";
  assert.equal((await proxy(req("/app", { authorization: basic("") }))).status, 401);
  process.env.TESTER_PASSWORD = "testers-1";
  var res = await proxy(req("/app", { authorization: basic("pw-123"), cookie: "bloom_demo=" + token("pw-123") }));
  assert.equal(res.status, 401);
  assert.match(await res.text(), /Bloom is in private testing\./);
});

test("real app: the tester password sets its own cookie; app.bloomivfcompanion.com serves /app", async function () {
  process.env.TESTER_PASSWORD = "testers-1";
  var ok = await proxy(req("/", { authorization: basic("testers-1") }, "app.bloomivfcompanion.com"));
  assert.equal(new URL(ok.headers.get("x-middleware-rewrite")).pathname, "/app");
  assert.match(ok.headers.get("set-cookie"), new RegExp("bloom_tester=" + testerToken("testers-1")));
  assert.ok(passedThrough(await proxy(req("/app", { cookie: "bloom_tester=" + testerToken("testers-1") }))));
  assert.equal((await proxy(req("/", {}, "app.bloomivfcompanion.com"))).status, 401);
});

test("the tester cookie opens Nora but not the demo page or its voice-over", async function () {
  process.env.DEMO_PASSWORD = "pw-123";
  process.env.TESTER_PASSWORD = "testers-1";
  var cookie = { cookie: "bloom_tester=" + testerToken("testers-1") };
  assert.ok(passedThrough(await proxy(req("/api/nora", cookie))));
  assert.equal((await proxy(req("/api/voice?line=0123abcd", cookie))).status, 401);
  assert.equal((await proxy(req("/demo-7q4x", cookie))).status, 401);
});

test("APP_OPEN=1 opens the real app on launch day, not the demo or Nora without an account", async function () {
  process.env.APP_OPEN = "1";
  assert.ok(passedThrough(await proxy(req("/app"))));
  assert.equal(new URL((await proxy(req("/", {}, "app.bloomivfcompanion.com"))).headers.get("x-middleware-rewrite")).pathname, "/app");
  assert.equal((await proxy(req("/demo-7q4x"))).status, 401);
  assert.equal((await proxy(req("/api/nora"))).status, 401);
});

test("Nora-in-the-screens API (/api/ai) has the same gate as the Nora chat", async function () {
  process.env.DEMO_PASSWORD = "pw-123";
  process.env.TESTER_PASSWORD = "testers-1";
  assert.equal((await proxy(req("/api/ai"))).status, 401);
  assert.ok(passedThrough(await proxy(req("/api/ai", { cookie: "bloom_demo=" + token("pw-123") }))));
  assert.ok(passedThrough(await proxy(req("/api/ai", { cookie: "bloom_tester=" + testerToken("testers-1") }))));
  assert.ok(passedThrough(await proxy(req("/api/ai", { authorization: "Bearer abc.def.ghi" }))));
});

test("the pilot dashboard has its own password: the demo and tester passwords don't open it", async function () {
  process.env.DEMO_PASSWORD = "pw-123";
  process.env.TESTER_PASSWORD = "testers-1";
  assert.equal((await proxy(req("/pilot", { authorization: basic("pw-123") }))).status, 401, "locked without PILOT_PASSWORD");
  process.env.PILOT_PASSWORD = "founder-1";
  assert.equal((await proxy(req("/pilot", { authorization: basic("testers-1"), cookie: "bloom_demo=" + token("pw-123") }))).status, 401);
  var ok = await proxy(req("/pilot", { authorization: basic("founder-1") }));
  assert.ok(passedThrough(ok));
  assert.match(ok.headers.get("set-cookie"), /bloom_pilot=/);
});

test("wrong passwords: after 10 from one address it is blocked for a while, even with the right one", async function () {
  process.env.TESTER_PASSWORD = "right-one";
  var ip = { "x-forwarded-for": "203.0.113.77" };
  for (var i = 0; i < 10; i++) {
    var res = await proxy(req("/app", { authorization: basic("guess" + i), ...ip }));
    assert.equal(res.status, 401, "attempt " + (i + 1));
  }
  assert.equal((await proxy(req("/app", { authorization: basic("guess-11"), ...ip }))).status, 429);
  assert.equal((await proxy(req("/app", { authorization: basic("right-one"), ...ip }))).status, 429, "blocked");
  assert.ok(passedThrough(await proxy(req("/app", { authorization: basic("right-one"), "x-forwarded-for": "203.0.113.78" }))), "other addresses unaffected");
  assert.equal((await proxy(req("/app", ip))).status, 401, "a visit without a password still just asks");
});

function post(path, body, headers, host) {
  return new NextRequest("https://" + (host || "bloomivfcompanion.com") + path, {
    method: "POST", body: body, headers: { "content-type": "application/x-www-form-urlencoded", ...(headers || {}) },
  });
}

test("password page: the form signs the tester in and goes back to the same address", async function () {
  process.env.TESTER_PASSWORD = "testers-1";
  var page = await proxy(req("/", {}, "app.bloomivfcompanion.com"));
  assert.equal(page.status, 401);
  assert.match(page.headers.get("content-type"), /text\/html/);
  assert.doesNotMatch(await page.text(), /didn/, "no error before she tries");
  var ok = await proxy(post("/", "password=testers-1", {}, "app.bloomivfcompanion.com"));
  assert.equal(ok.status, 303);
  assert.equal(new URL(ok.headers.get("location")).href, "https://app.bloomivfcompanion.com/");
  assert.match(ok.headers.get("set-cookie"), new RegExp("bloom_tester=" + testerToken("testers-1")));
  assert.match(ok.headers.get("set-cookie"), /HttpOnly/i);
});

test("password page: a wrong password shows the page again with a message, and is rate limited", async function () {
  process.env.TESTER_PASSWORD = "testers-1";
  var wrong = await proxy(post("/app", "password=nope", { "x-forwarded-for": "198.51.100.21" }));
  assert.equal(wrong.status, 401);
  assert.equal(wrong.headers.get("set-cookie"), null);
  assert.match(await wrong.text(), /didn\u2019t work/);
  for (var i = 0; i < 10; i++) await proxy(post("/app", "password=nope", { "x-forwarded-for": "198.51.100.21" }));
  assert.equal((await proxy(post("/app", "password=testers-1", { "x-forwarded-for": "198.51.100.21" }))).status, 429);
});

test("password page: the tester password posted to the demo does not open it", async function () {
  process.env.DEMO_PASSWORD = "pw-123";
  process.env.TESTER_PASSWORD = "testers-1";
  var res = await proxy(post("/demo-7q4x", "password=testers-1", { "x-forwarded-for": "198.51.100.22" }));
  assert.equal(res.status, 401);
  assert.equal(res.headers.get("set-cookie"), null);
});
