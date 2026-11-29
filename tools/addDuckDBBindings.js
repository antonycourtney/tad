#!/usr/bin/env node
/*
 * Adds DuckDB's native package for other architectures to node_modules, so
 * that one electron-builder run can package Tad for each of them: on macOS,
 * `node tools/addDuckDBBindings.js darwin-x64 darwin-arm64`. (npm installs
 * only the package for the machine it runs on. tools/afterPack.js removes
 * the ones an app doesn't need.)
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const root = path.resolve(__dirname, "..");
const duckdbDir = path.join(root, "node_modules", "@duckdb");
const bindings = JSON.parse(fs.readFileSync(path.join(duckdbDir, "node-bindings", "package.json"), "utf8"));

for (const target of process.argv.slice(2)) {
  const name = `@duckdb/node-bindings-${target}`;
  const version = (bindings.optionalDependencies ?? {})[name];
  if (!version) {
    throw new Error(`${name} isn't one of @duckdb/node-bindings' packages`);
  }
  const dest = path.join(duckdbDir, `node-bindings-${target}`);
  if (fs.existsSync(path.join(dest, "package.json"))) {
    console.log(`${name}: already there`);
    continue;
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "duckdb-bindings-"));
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const tgz = execFileSync(npm, ["pack", `${name}@${version}`, "--pack-destination", tmp], {
    cwd: tmp,
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .pop();
  fs.mkdirSync(dest, { recursive: true });
  execFileSync("tar", ["-xzf", path.join(tmp, tgz), "-C", dest, "--strip-components=1"]);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`${name}@${version}: added`);
}
