import assert from "node:assert/strict";
import { test } from "node:test";
import { isPrivatePath } from "../src/analytics.js";

test("admin, login and profile pages are not tracked", () => {
  for (const path of ["/admin", "/admin/", "/admin/projects/abc", "/login", "/profile", "/password-hash"]) {
    assert.equal(isPrivatePath(path), true, path);
  }
});

test("public pages are tracked", () => {
  for (const path of ["/", "/projects", "/projects/jetboard", "/administrator-notes"]) {
    assert.equal(isPrivatePath(path), false, path);
  }
});
