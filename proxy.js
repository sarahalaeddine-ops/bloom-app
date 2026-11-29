import { NextResponse } from "next/server";
import { DEMO, PILOT, TESTERS, passToken, expectedToken, sameToken, hasGateCookie } from "./lib/gates";
import { createRateLimiter, clientIp } from "./lib/rate-limit";

// Three password gates, each asked once on a simple password page and then remembered by a
// cookie for 30 days. Without its password set, a gate stays locked.
//
// - The investor demo (/demo-7q4x, DEMO_PASSWORD): Sarah's demo, the self-playing film, the
//   voice-over API.
// - The real app (TESTER_PASSWORD): real accounts only, no demo. It lives at
//   app.bloomivfcompanion.com (its homepage is served from /app) and at bloomivfcompanion.com/app.
//   APP_OPEN=1 removes this gate on launch day. The public website at / is never gated.
// - The pilot dashboard (/pilot, PILOT_PASSWORD): for the founder only.
//
// The native app (docs/sa6/app-store.md) has no cookie. For Nora's APIs only (/api/nora, the chat,
// and /api/ai, Nora inside the screens):
// - requests carrying "Authorization: Bearer <token>" go through to the route, which verifies the
//   Supabase session itself and answers 401 when it is not valid;
// - CORS preflights (OPTIONS) go through so the route can answer them (they carry no data).
// Otherwise they need the demo or the tester cookie; the voice-over needs the demo cookie.
var MAX_AGE = 60 * 60 * 24 * 30;

// Wrong passwords: after 10 in 15 minutes from one address, that address gets "Too many attempts"
// for the rest of the window, so a shared password can't be guessed by trying a word list.
// In-memory, per server instance (lib/rate-limit.js), like the API limits.
var wrongPasswords = createRateLimiter({ limit: 10, windowMs: 15 * 60 * 1000 });

var blocked = new Map(); // gate + address -> blocked until (ms)

function tooMany() {
  return new Response("Too many attempts. Please try again later.", { status: 429, headers: { "Retry-After": "900" } });
}

function hasCookie(request, gate) {
  return hasGateCookie(request, gate);
}

function passwordFromHeader(header) {
  if (!header || !header.startsWith("Basic ")) return null;
  try {
    var decoded = atob(header.slice(6));
    return decoded.slice(decoded.indexOf(":") + 1);
  } catch {
    return null;
  }
}

function hasBearer(request) {
  var header = request.headers.get("authorization");
  return !!header && header.slice(0, 7).toLowerCase() === "bearer " && header.slice(7).trim().length > 0;
}

function appOpen() {
  var v = (process.env.APP_OPEN || "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

// Lets the visitor through with the cookie or the right password (then sets the cookie). The password
// comes from the page's own form (a POST to the same address) or, for older links and scripts, from
// Basic auth. The form replaces the browser's password pop-up, which phones and in-app browsers
// (WhatsApp, Instagram) often never show, leaving testers stuck with no way to type it.
async function gatePage(request, gate, pass) {
  var expected = await expectedToken(gate);
  if (expected && sameToken(request.cookies.get(gate.cookie)?.value, expected)) return pass();
  var fromForm = request.method === "POST";
  var given = fromForm ? await passwordFromForm(request) : passwordFromHeader(request.headers.get("authorization"));
  if (given !== null) {
    var key = gate.cookie + ":" + clientIp(request);
    if (blocked.has(key) && blocked.get(key) > Date.now()) return tooMany();
    if (expected && sameToken(await passToken(gate, given), expected)) {
      // After the form, go back to the same address with a GET, so a refresh doesn't resend it.
      var res = fromForm ? NextResponse.redirect(request.nextUrl, 303) : pass();
      res.cookies.set(gate.cookie, expected, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: MAX_AGE });
      return res;
    }
    var hit = wrongPasswords.check(key);
    if (!hit.ok) {
      if (blocked.size > 10000) blocked.forEach(function (until, k) { if (until <= Date.now()) blocked.delete(k); });
      blocked.set(key, Date.now() + hit.retryAfter * 1000);
      return tooMany();
    }
  }
  return new Response(gateForm(gate, given !== null && given !== ""), {
    status: 401,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

async function passwordFromForm(request) {
  try {
    var form = await request.formData();
    var v = form.get("password");
    return typeof v === "string" ? v.slice(0, 200) : "";
  } catch {
    return "";
  }
}

function gateForm(gate, wrong) {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>' + gate.realm + '</title>' +
    '<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#FAF7F4;font-family:system-ui,-apple-system,sans-serif;color:#1A1014}' +
    'main{width:100%;max-width:360px;padding:32px 24px;box-sizing:border-box;text-align:center}' +
    '.b{font-family:Georgia,serif;font-size:32px;color:#6D3FB0;margin:0 0 8px}p{margin:0 0 20px;color:#5E4E66;font-size:16px;line-height:1.45}' +
    'input,button{width:100%;box-sizing:border-box;font-size:17px;border-radius:14px;padding:14px 16px}' +
    'input{border:1px solid #D9CCE3;background:#fff;margin-bottom:12px}button{border:0;background:#6D3FB0;color:#fff;font-weight:600}' +
    '.e{color:#B3261E;font-weight:600}</style></head><body><main>' +
    '<p class="b">bloom \u2726</p>' +
    '<p>' + gate.page + '<br>Enter the password you were sent.<br><span dir="rtl" lang="ar">\u0623\u062f\u062e\u0644\u064a \u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 \u0627\u0644\u062a\u064a \u0648\u0635\u0644\u062a\u0643.</span></p>' +
    (wrong ? '<p class="e" role="alert">That password didn\u2019t work. Please try again.</p>' : '') +
    '<form method="post"><input type="password" name="password" autocomplete="current-password" placeholder="Password" aria-label="Password" required autofocus>' +
    '<button type="submit">Continue</button></form></main></body></html>';
}

export async function proxy(request) {
  var path = request.nextUrl.pathname;

  if (path.startsWith("/api/")) {
    if (await hasCookie(request, DEMO)) return NextResponse.next();
    if (path === "/api/nora" || path === "/api/ai") {
      if (request.method === "OPTIONS" || hasBearer(request)) return NextResponse.next();
      if (await hasCookie(request, TESTERS)) return NextResponse.next();
    }
    return Response.json({ error: "Not authorized" }, { status: 401 });
  }

  var appHost = request.nextUrl.hostname.startsWith("app.");
  if (path === "/" && !appHost) return NextResponse.next(); // the public website

  if (path === "/" || path === "/app" || path.startsWith("/app/")) {
    var pass = function () { return path === "/" ? NextResponse.rewrite(new URL("/app", request.url)) : NextResponse.next(); };
    return appOpen() ? pass() : gatePage(request, TESTERS, pass);
  }

  if (path === "/pilot") return gatePage(request, PILOT, function () { return NextResponse.next(); });

  return gatePage(request, DEMO, function () { return NextResponse.next(); });
}

export const config = {
  matcher: ["/", "/app", "/app/:path*", "/demo-7q4x", "/demo-7q4x/:path*", "/pilot", "/api/nora", "/api/ai", "/api/voice"],
};
