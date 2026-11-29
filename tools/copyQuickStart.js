#!/usr/bin/env node
/*
 * Copies the app's Quick Start (packages/tad-app/html/userdocs) to the
 * website (doc/site), so the two stay the same (#173). Run it after changing
 * the page or retaking its screenshots (QUICKSTART_SHOTS=1, e2e/quickstart-shots.e2e.ts).
 */
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const from = path.join(root, "packages", "tad-app", "html", "userdocs");
const to = path.join(root, "doc", "site");

fs.copyFileSync(path.join(from, "quickstart.html"), path.join(to, "quickstart.html"));
for (const f of fs.readdirSync(path.join(from, "images"))) {
  if (/^qs-.*\.png$/.test(f)) {
    fs.copyFileSync(path.join(from, "images", f), path.join(to, "images", f));
  }
}
console.log("Copied the Quick Start to doc/site.");
