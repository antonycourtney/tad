#!/usr/bin/env node
/*
 * Checks the Windows update file (latest.yml) against the installers beside
 * it, as a release will publish them:
 *
 * - each file it lists is there (on CI the installer's name has spaces where
 *   latest.yml, and the release, have hyphens), with that size and sha512;
 * - electron-updater, as Tad's Install… runs it, picks each machine's own
 *   installer: the Intel one on x64, the ARM one on arm64. It looks for its
 *   architecture in the file names and otherwise takes the first file, so
 *   the order matters (Provider.findFile).
 *
 *   node tools/ci/check-update-files.js <folder with latest.yml>
 */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { findFile, parseUpdateInfo, resolveFiles } = require("electron-updater/out/providers/Provider");

const dir = process.argv[2];
if (!dir) {
  console.error("usage: check-update-files.js <folder with latest.yml>");
  process.exit(2);
}
const ymlPath = path.join(dir, "latest.yml");
const info = parseUpdateInfo(fs.readFileSync(ymlPath, "utf8"), "latest.yml", ymlPath);
let failed = false;
const fail = (msg) => {
  console.error(`FAIL: ${msg}`);
  failed = true;
};

for (const f of info.files) {
  const name = fs.readdirSync(dir).find((n) => n.replace(/ /g, "-") === f.url);
  const onDisk = name && path.join(dir, name);
  if (!onDisk) {
    fail(`latest.yml lists ${f.url}, which isn't in ${dir}`);
    continue;
  }
  const data = fs.readFileSync(onDisk);
  const sha512 = crypto.createHash("sha512").update(data).digest("base64");
  if (data.length !== f.size) fail(`${f.url}: latest.yml says ${f.size} bytes, the file has ${data.length}`);
  if (sha512 !== f.sha512) fail(`${f.url}: its sha512 isn't the one latest.yml gives`);
  if (data.length === f.size && sha512 === f.sha512) console.log(`${f.url}: size and sha512 match`);
}

const base = new URL("https://github.com/antonycourtney/tad/releases/download/v" + info.version + "/");
const expected = { x64: (url) => !url.includes("-arm64"), arm64: (url) => url.includes("-arm64") };
for (const arch of Object.keys(expected)) {
  // findFile reads process.arch, as it does on the user's machine:
  Object.defineProperty(process, "arch", { value: arch, configurable: true });
  const chosen = findFile(resolveFiles(info, base), "exe");
  const name = chosen ? path.basename(chosen.url.pathname) : "nothing";
  if (chosen && expected[arch](name)) {
    console.log(`On ${arch}, Install… downloads ${name}`);
  } else {
    fail(`on ${arch}, Install… would download ${name}`);
  }
}
if (!info.files.some((f) => f.url.includes("-arm64"))) fail("latest.yml lists no ARM installer");
process.exit(failed ? 1 : 0);
