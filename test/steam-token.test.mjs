// The app's Steam Web API token: Steam retired pointssummary/ajaxgetasyncconfig (it redirects to the front page),
// so the token is read from the signed-in store page's #application_config instead (src/main/steam.js).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const steam = require("../src/main/steam.js");

const TOKEN = "eyJhbGciOiJFZERTQSJ9.eyJzdWIiOiI3NjU2MTE5OCJ9.c2lnbmF0dXJl";
const attr = (obj) => JSON.stringify(obj).replace(/"/g, "&quot;");
const page = (cfg) => `<html><body><div id="application_config" style="display: none;" data-config="${attr({ EUNIVERSE: 1 })}" ${cfg}></div></body></html>`;

test("the token is read from a signed-in store page, in either place Steam puts it", () => {
  assert.equal(steam.tokenFromStorePage(page(`data-store_user_config="${attr({ webapi_token: TOKEN, shoppingcart: null })}"`)), TOKEN);
  assert.equal(steam.tokenFromStorePage(page(`data-loyalty_webapi_token="${attr(TOKEN)}"`)), TOKEN);
});

test("a signed-out page, or junk, gives no token", () => {
  assert.equal(steam.tokenFromStorePage(page(`data-store_user_config="${attr({ shoppingcart: null })}"`)), null);
  assert.equal(steam.tokenFromStorePage(page(`data-loyalty_webapi_token="${attr("not a token")}"`)), null);
  assert.equal(steam.tokenFromStorePage("<html>nothing here</html>"), null);
  assert.equal(steam.tokenFromStorePage(""), null);
});

test("when the old address answers with the front page, the token comes from the store page", async () => {
  const front = page(`data-store_user_config="${attr({ webapi_token: TOKEN })}"`);
  const asked = [];
  const fetchImpl = async (url) => {
    asked.push(url);
    return new Response(front, { status: 200, headers: { "content-type": "text/html" } }); // the redirect, followed
  };
  assert.equal(await steam.fetchWebApiToken({ fetchImpl }), TOKEN);
  assert.ok(asked[0].includes("ajaxgetasyncconfig") && asked.some((u) => u === "https://store.steampowered.com/"));
});

test("the old address still wins while it works", async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ success: 1, data: { webapi_token: TOKEN } }), { status: 200 });
  assert.equal(await steam.fetchWebApiToken({ fetchImpl }), TOKEN);
});

test("signed out everywhere: a clear error, not a JSON complaint", async () => {
  const fetchImpl = async () => new Response(page(""), { status: 200 });
  await assert.rejects(steam.fetchWebApiToken({ fetchImpl }), (e) => e.code === "no_token");
});

const jwt = (payload) => `eyAidHlwIjogIkpXVCJ9.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.c2lnbmF0dXJl`;

test("the token in the store's sign-in cookie is used first, without asking Steam", async () => {
  const fresh = jwt({ sub: "76561198000000001", aud: ["web:store"], exp: Math.floor(Date.now() / 1000) + 86400 });
  let asked = 0;
  const fetchImpl = async () => (asked++, new Response("<html></html>", { status: 200 }));
  assert.equal(await steam.fetchWebApiToken({ fetchImpl, cookieToken: fresh }), fresh);
  assert.equal(asked, 0);
});

test("an expired or malformed cookie token is skipped for the other ways", async () => {
  const stale = jwt({ sub: "76561198000000001", exp: Math.floor(Date.now() / 1000) - 10 });
  const fetchImpl = async () => new Response(JSON.stringify({ data: { webapi_token: TOKEN } }), { status: 200 });
  assert.equal(await steam.fetchWebApiToken({ fetchImpl, cookieToken: stale }), TOKEN);
  assert.equal(await steam.fetchWebApiToken({ fetchImpl, cookieToken: "nope" }), TOKEN);
});
