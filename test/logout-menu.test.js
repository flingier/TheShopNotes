import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { isAdminSession, requestLogout, sessionWaitMessage } from "../src/useSession.js";

function between(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `missing ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  assert.notEqual(end, -1, `missing ${endMarker}`);
  return source.slice(start, end + endMarker.length);
}

describe("admin menu logout", () => {
  test("logout posts to the same origin and clears a ready admin session", async () => {
    const calls = [];
    const session = await requestLogout(async (url, options) => {
      calls.push({ url, options });
      return {
        ok: true,
        async json() {
          return { ok: true };
        },
      };
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "/api/logout");
    assert.equal(calls[0].options.method, "POST");
    assert.equal(calls[0].options.credentials, "same-origin");
    assert.equal(calls[0].options.headers.Accept, "application/json");
    assert.equal(session.status, "ready");
    assert.equal(session.username, null);
    assert.equal(session.signedOut, true);
    assert.equal(isAdminSession(session), false);
    assert.equal(sessionWaitMessage(session), "Logging out.");
  });

  test("a failed logout leaves the session signed in", async () => {
    await assert.rejects(
      () =>
        requestLogout(async () => ({
          ok: false,
          status: 403,
          async json() {
            return { error: "Forbidden." };
          },
        })),
      (error) => error.message === "Forbidden.",
    );
    await assert.rejects(
      () =>
        requestLogout(async () => {
          throw new Error("network down");
        }),
      (error) => error.message === "Could not log out. Try again.",
    );
    await assert.rejects(
      () =>
        requestLogout(async () => ({
          ok: false,
          status: 500,
          async json() {
            throw new Error("not json");
          },
        })),
      (error) => error.message === "Could not log out. Try again.",
    );
  });

  test("the admin menu offers Log out as a menuitem and returns home", () => {
    const shell = readFileSync("src/Shell.jsx", "utf8");
    const session = readFileSync("src/useSession.js", "utf8");
    const admin = readFileSync("src/Admin.jsx", "utf8");
    const menu = between(shell, 'id="admin-menu"', "</div>");

    assert.ok(menu.indexOf("Projects") < menu.indexOf("Profile"));
    assert.ok(menu.indexOf("Profile") < menu.indexOf("Log out"));
    assert.match(menu, /role="menuitem" href="\/profile"/);
    assert.match(
      menu,
      /<button[\s\S]*role="menuitem"[\s\S]*onClick=\{onLogout\}[\s\S]*>\s*Log out\s*<\/button>/,
    );
    assert.match(shell, /role="alert"/);
    assert.match(shell, /if \(pendingRef\.current\) return/);
    assert.equal(menu.includes("disabled={pending}"), false);
    assert.match(shell, /await session\.signOut\(\)/);
    assert.match(session, /const next = await requestLogout\(\)/);
    assert.match(session, /window\.location\.assign\("\/"\)/);
    assert.match(session, /if \(session\.signedOut\) return/);
    assert.match(admin, /await session\.signOut\(\)/);
  });
});
