// (@electron/notarize is an ES module: imported when it's needed.)

exports.default = async function notarizing(context) {
  const { electronPlatformName, appOutDir } = context;
  if (electronPlatformName !== "darwin") {
    return;
  }

  const appName = context.packager.appInfo.productFilename;
  if (process.env.CSC_IDENTITY_AUTO_DISCOVERY === "false") {
    // An unsigned build (for trying the packaging out), which can't be notarized:
    console.log("notarize.js: not signed (CSC_IDENTITY_AUTO_DISCOVERY=false), so not notarized");
    return;
  }
  const appleId = process.env.APPLEID;
  if (!appleId) {
    console.error(
      "notarize.js: APPLEID env var not set. Please set APPLEID and APPLEIDPASS env vars to your Apple ID and password"
    );
    throw new Error("notarize: Apple ID credentials not set");
  }

  const { notarize } = await import("@electron/notarize");
  await notarize({
    appBundleId: "com.antonycourtney.tad",
    appPath: `${appOutDir}/${appName}.app`,
    appleId,
    appleIdPassword: process.env.APPLEIDPASS,
    teamId: "VPS8BQAV8D",
  });
  console.log(`notarize.js: notarized ${appName}.app (${context.arch === 3 ? "arm64" : "x64"})`);
};
