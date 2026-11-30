#!/usr/bin/env node
/*
 * Downloads an artifact of the Azure Pipelines build of a commit, waiting
 * for the build to publish it, and unpacks it. For the ARM checks on GitHub
 * Actions (.github/workflows/arm.yml), which test what Azure built: Azure
 * has no ARM agents.
 *
 *   node tools/ci/azure-artifact.js <commit> <artifact name> <folder>
 *
 * The artifact is unpacked to <folder>/<artifact name>. The project is
 * public, so this needs no token. Waits up to 90 minutes for the build to
 * start and publish the artifact; fails at once if the build finished
 * without it.
 */
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const [sha, artifact, dest] = process.argv.slice(2);
if (!sha || !artifact || !dest) {
  console.error("usage: azure-artifact.js <commit> <artifact name> <folder>");
  process.exit(2);
}
const API = "https://dev.azure.com/antonycourtney/72b4a078-5b8c-4f77-b413-e48a265309c4/_apis/build/builds";
const deadline = Date.now() + 90 * 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  // (Azure's JSON can start with a byte order mark.)
  return JSON.parse((await res.text()).replace(/^﻿/, ""));
}

async function main() {
  let said = "";
  const say = (s) => s !== said && console.log((said = s));
  for (;;) {
    let builds = [];
    try {
      builds = (await getJson(`${API}?api-version=7.1&$top=30&queryOrder=queueTimeDescending`)).value;
    } catch (e) {
      say(`(Azure: ${e.message}; trying again)`);
    }
    const build = builds.find((b) => b.sourceVersion === sha);
    if (!build) {
      say(`Waiting for Azure Pipelines to start a build of ${sha}`);
    } else {
      let found;
      try {
        found = (await getJson(`${API}/${build.id}/artifacts?api-version=7.1`)).value.find((a) => a.name === artifact);
      } catch (e) {
        say(`(Azure: ${e.message}; trying again)`);
      }
      if (found) {
        console.log(`Build ${build.buildNumber} (${build.id}) has ${artifact}: downloading`);
        const res = await fetch(found.resource.downloadUrl);
        if (!res.ok) throw new Error(`downloading ${artifact}: HTTP ${res.status}`);
        fs.mkdirSync(dest, { recursive: true });
        const zip = path.join(dest, `${artifact}.zip`);
        fs.writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
        // (Windows' tar is bsdtar, which reads zip files; Linux has unzip.)
        if (process.platform === "win32") execFileSync("tar", ["-xf", zip, "-C", dest], { stdio: "inherit" });
        else execFileSync("unzip", ["-q", "-o", zip, "-d", dest], { stdio: "inherit" });
        fs.rmSync(zip);
        for (const f of fs.readdirSync(path.join(dest, artifact))) console.log(`  ${f}`);
        return;
      }
      if (build.status === "completed") throw new Error(`build ${build.buildNumber} finished (${build.result}) without ${artifact}`);
      say(`Waiting for build ${build.buildNumber} (${build.id}) to publish ${artifact}`);
    }
    if (Date.now() > deadline) throw new Error(`gave up waiting for ${artifact} of ${sha}`);
    await sleep(30 * 1000);
  }
}

main().catch((e) => {
  console.error(`FAIL: ${e.message}`);
  process.exit(1);
});
