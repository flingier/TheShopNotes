import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { isAdminSession } from "../src/useSession.js";

function between(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `missing ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  assert.notEqual(end, -1, `missing ${endMarker}`);
  return source.slice(start, end + endMarker.length);
}

describe("projects menu visibility", () => {
  test("the projects link waits until the admin session is ready", () => {
    assert.equal(isAdminSession({ status: "loading", username: null }), false);
    assert.equal(isAdminSession({ status: "loading", username: "admin" }), false);
    assert.equal(isAdminSession({ status: "ready", username: null }), false);
    assert.equal(isAdminSession({ status: "ready", username: "" }), false);
    assert.equal(isAdminSession({ status: "ready", username: "admin" }), true);
  });

  test("visitor pages do not promote the projects index", () => {
    const shell = readFileSync("src/Shell.jsx", "utf8");
    const home = readFileSync("src/Home.jsx", "utf8");
    const projects = readFileSync("src/Projects.jsx", "utf8");
    const nav = between(shell, '<nav className="nav"', "</nav>");
    const footer = between(shell, "<footer", "</footer>");

    assert.match(shell, /const loggedIn = isAdminSession\(session\)/);
    assert.equal((nav.match(/href="\/projects"/g) || []).length, 1);
    assert.match(
      nav,
      /\{loggedIn \? \(\s*<a href="\/projects" aria-current=\{onProjects \? "page" : undefined\}>\s*Projects\s*<\/a>\s*\) : null\}/,
    );
    assert.match(nav, />Notes</);
    assert.match(nav, />The bench</);
    assert.match(nav, /\{authLabel\}/);
    assert.match(shell, /const authLabel = loggedIn \? "Admin" : "Log in"/);
    assert.match(nav, />\s*Watch on YouTube\s*</);
    assert.equal(footer.includes("/projects"), false);

    assert.match(home, /const loggedIn = isAdminSession\(useSession\(\)\)/);
    assert.equal((home.match(/href="\/projects"/g) || []).length, 1);
    assert.match(
      home,
      /\{loggedIn \? \(\s*<a className="button button-line" href="\/projects">\s*Projects\s*<\/a>\s*\) : null\}/,
    );
    assert.match(home, /const admin = isAdminSession\(session\)/);
    assert.match(home, /benchCardActions\(project, \{ live, admin \}\)/);
    assert.match(home, /href=\{openHref\}/);
    assert.match(home, />\s*Open\s*</);
    assert.equal(home.includes('<a className="sheet project-card"'), false);
    assert.match(home, /href=\{editHref\}/);

    assert.match(projects, /<Missing showIndex=\{isAdminSession\(session\)\} \/>/);
    assert.equal((projects.match(/href="\/projects"/g) || []).length, 1);
    assert.match(
      projects,
      /\{showIndex \? \(\s*<a className="text-link" href="\/projects">\s*All projects\s*<\/a>\s*\) : \(\s*<a className="text-link" href="\/#bench">\s*The bench\s*<\/a>\s*\)\}/,
    );
  });
});
