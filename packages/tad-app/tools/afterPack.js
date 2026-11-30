/**
 * electron-builder afterPack hook (before signing).
 *
 * DuckDB's native code comes in a package per platform and architecture
 * (@duckdb/node-bindings-darwin-arm64 and so on), each 60-70 MB. One run can
 * package Tad for more than one architecture (both Macs:
 * tools/addDuckDBBindings.js adds the other's package), so each app keeps
 * only its own, and the build fails if that one is missing. On Linux that
 * leaves out the musl package (node-bindings-linux-x64-musl), which npm
 * installs beside the glibc one: DuckDB loads it only on a musl system,
 * where Electron, built for glibc, doesn't run.
 */
const fs = require("fs");
const path = require("path");

// electron-builder's Arch enum (builder-util):
const ARCH_NAMES = { 0: "ia32", 1: "x64", 2: "armv7l", 3: "arm64", 4: "universal" };

/**
 * electron-builder (26.18) adds the file associations' MIME types to the
 * configured linux.mimeTypes array itself, each time it writes a package's
 * desktop entry, and every Linux package shares that array: the ARM .deb
 * listed Tad's own types twice, the .rpms three and four times, and
 * desktop-file-validate warns on it. So adding a type that's there already
 * does nothing, for this array.
 */
function addEachMimeTypeOnce(packager) {
  const mimeTypes = packager.platformSpecificBuildOptions.mimeTypes;
  if (Array.isArray(mimeTypes) && mimeTypes.push === Array.prototype.push) {
    Object.defineProperty(mimeTypes, "push", {
      value(...items) {
        for (const item of items) {
          if (!this.includes(item)) {
            Array.prototype.push.call(this, item);
          }
        }
        return this.length;
      },
    });
  }
}

async function afterPack(context) {
  const platform = context.electronPlatformName;
  if (platform === "linux") {
    addEachMimeTypeOnce(context.packager);
  }
  const arch = ARCH_NAMES[context.arch] ?? String(context.arch);
  const resources =
    platform === "darwin"
      ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, "Contents", "Resources")
      : path.join(context.appOutDir, "resources");
  const dir = path.join(resources, "app.asar.unpacked", "node_modules", "@duckdb");
  const own = `node-bindings-${platform}-${arch}`;
  if (!fs.existsSync(path.join(dir, own))) {
    throw new Error(`afterPack: the ${platform} ${arch} build has no @duckdb/${own} (see tools/addDuckDBBindings.js)`);
  }
  for (const name of fs.readdirSync(dir)) {
    if (name.startsWith("node-bindings-") && name !== own) {
      fs.rmSync(path.join(dir, name), { recursive: true, force: true });
      console.log(`afterPack: the ${platform} ${arch} build leaves out @duckdb/${name}`);
    }
  }
}

exports.default = afterPack;
