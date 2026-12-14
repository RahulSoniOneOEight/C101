import assert from "node:assert/strict";
import { MedusaAdminInvites } from "../auth/medusa-invites.js";

/** Unit test with a fake Medusa admin API. No network or credentials are used. */

function jwt(expSecondsFromNow: number): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({ exp: Math.floor(Date.now() / 1000) + expSecondsFromNow }),
  ).toString("base64url");
  return `${header}.${payload}.signature`;
}

let loginCount = 0;
let createCount = 0;
let rejectNextCreate = false;

const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  if (url.endsWith("/auth/user/emailpass")) {
    loginCount += 1;
    return new Response(JSON.stringify({ token: jwt(3600) }), { status: 200 });
  }
  if (url.endsWith("/admin/invites")) {
    createCount += 1;
    if (rejectNextCreate) {
      rejectNextCreate = false;
      return new Response("unauthorized", { status: 401 });
    }
    const body = JSON.parse(String(init?.body)) as { email: string };
    return new Response(
      JSON.stringify({
        invite: { id: `inv_${createCount}`, email: body.email, token: `token_${createCount}` },
      }),
      { status: 200 },
    );
  }
  return new Response("not found", { status: 404 });
}) as unknown as typeof fetch;

const invites = new MedusaAdminInvites({
  baseUrl: "http://medusa-api:9010",
  email: "admin@buildkart.test",
  password: "secret",
  adminBaseUrl: "https://ops-staging.pinakaplay.cloud",
  fetchImpl: fakeFetch,
});

const first = await invites.createInvite("new@example.com");
assert.equal(first.id, "inv_1");
assert.equal(first.email, "new@example.com");
assert.equal(
  first.url,
  "https://ops-staging.pinakaplay.cloud/dashboard/invite?token=token_1",
);
assert.equal(loginCount, 1, "login token is cached");

const second = await invites.createInvite("second@example.com");
assert.equal(second.id, "inv_2");
assert.equal(loginCount, 1, "second invite reuses the cached token");
console.log("PASS invite creation, URL construction and token cache");

rejectNextCreate = true;
const retried = await invites.createInvite("retry@example.com");
assert.equal(retried.id, "inv_4");
assert.equal(loginCount, 2, "401 refreshes the admin token once");
console.log("PASS 401 refreshes the admin token and retries");

const failing = new MedusaAdminInvites({
  baseUrl: "http://medusa-api:9010",
  email: "admin@buildkart.test",
  password: "wrong",
  adminBaseUrl: "https://ops-staging.pinakaplay.cloud",
  fetchImpl: (async () => new Response("bad credentials", { status: 401 })) as unknown as typeof fetch,
});
await assert.rejects(() => failing.createInvite("x@example.com"), /login failed/);
console.log("PASS login failure is reported");

// --- reissue: replaces stale pending invites, never revokes an accepted one ---
{
  const calls: Array<{ method: string; url: string }> = [];
  let invitesDb: Array<{ id: string; email: string; accepted: boolean }> = [];
  let nextInvite = 100;
  const fake = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.endsWith("/auth/user/emailpass")) {
      return new Response(JSON.stringify({ token: jwt(3600) }), { status: 200 });
    }
    const parsed = new URL(url);
    if (parsed.pathname === "/admin/invites" && method === "GET") {
      calls.push({ method, url });
      const limit = Number(parsed.searchParams.get("limit") ?? "100");
      const offset = Number(parsed.searchParams.get("offset") ?? "0");
      return new Response(
        JSON.stringify({ invites: invitesDb.slice(offset, offset + limit), count: invitesDb.length }),
        { status: 200 },
      );
    }
    if (parsed.pathname === "/admin/invites" && method === "POST") {
      const body = JSON.parse(String(init?.body)) as { email: string };
      calls.push({ method, url });
      if (invitesDb.some((i) => i.email.toLowerCase() === body.email.toLowerCase())) {
        return new Response(
          JSON.stringify({
            type: "invalid_data",
            message: `Invite with email: ${body.email}, already exists.`,
          }),
          { status: 400 },
        );
      }
      nextInvite += 1;
      const id = `inv_new_${nextInvite}`;
      invitesDb.push({ id, email: body.email, accepted: false });
      return new Response(
        JSON.stringify({ invite: { id, email: body.email, token: `token_new_${nextInvite}` } }),
        { status: 200 },
      );
    }
    const del = parsed.pathname.match(/^\/admin\/invites\/(.+)$/);
    if (del && method === "DELETE") {
      calls.push({ method, url });
      invitesDb = invitesDb.filter((i) => i.id !== decodeURIComponent(del[1]));
      return new Response(JSON.stringify({ id: del[1], object: "invite", deleted: true }), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  }) as unknown as typeof fetch;

  const client = new MedusaAdminInvites({
    baseUrl: "http://medusa-api:9010",
    email: "admin@buildkart.test",
    password: "secret",
    adminBaseUrl: "https://ops.gazarbee.com",
    fetchImpl: fake,
  });

  invitesDb = [
    { id: "inv_old", email: "stale@example.com", accepted: false },
    { id: "inv_other", email: "other@example.com", accepted: false },
  ];
  const fresh = await client.reissueInvite("Stale@Example.com");
  assert.deepEqual(fresh.replacedInviteIds, ["inv_old"]);
  assert.ok(fresh.url.startsWith("https://ops.gazarbee.com/dashboard/invite?token="));
  assert.equal(invitesDb.some((i) => i.id === "inv_old"), false, "stale invite is revoked");
  assert.equal(invitesDb.some((i) => i.id === "inv_other"), true, "other addresses are untouched");
  console.log("PASS reissue replaces a stale pending invite and leaves other addresses alone");

  invitesDb = [{ id: "inv_acc", email: "accepted@example.com", accepted: true }];
  const beforeAccepted = calls.length;
  await assert.rejects(
    () => client.reissueInvite("accepted@example.com"),
    /accepted invite/i,
  );
  assert.equal(
    calls.slice(beforeAccepted).some((c) => c.method === "DELETE"),
    false,
    "accepted invites are never revoked",
  );
  assert.equal(invitesDb.some((i) => i.id === "inv_acc"), true);
  console.log("PASS reissue refuses to revoke an accepted invite and explains why");

  invitesDb = [];
  const beforeNew = calls.length;
  const brandNew = await client.reissueInvite("brand-new@example.com");
  assert.ok(brandNew.id.startsWith("inv_new_"));
  assert.equal(brandNew.replacedInviteIds, undefined);
  assert.deepEqual(
    calls.slice(beforeNew).map((c) => `${c.method} ${c.url.includes("?") ? "list" : "create"}`),
    ["POST create"],
    "a new address is created directly without listing or deleting",
  );
  console.log("PASS reissue creates directly for a new address without listing or deleting");

  invitesDb = [];
  for (let i = 0; i < 100; i += 1) {
    invitesDb.push({ id: `inv_p1_${i}`, email: `p${i}@example.com`, accepted: false });
  }
  invitesDb.push({ id: "inv_p2_target", email: "page2@example.com", accepted: false });
  const paged = await client.reissueInvite("page2@example.com");
  assert.deepEqual(paged.replacedInviteIds, ["inv_p2_target"]);
  assert.equal(invitesDb.some((i) => i.id === "inv_p2_target"), false);
  console.log("PASS reissue finds an invite on a later list page");
}

console.log("ALL MEDUSA INVITE CHECKS PASSED");
