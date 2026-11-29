# Flatpak (Flathub)

Files for publishing Tad on [Flathub](https://flathub.org) ([#226](https://github.com/antonycourtney/tad/issues/226)). Flathub builds from a manifest in its own repository. This one repackages the release's Linux build (`tad-<version>.tar.bz2`) on the Electron base app, as most Electron apps there do.

- `com.tadviewer.Tad.yml`: the manifest.
- `tad.sh`: the launcher, through `zypak-wrapper` for Electron's sandbox.
- `com.tadviewer.Tad.desktop`: the desktop entry.
- `com.tadviewer.Tad.metainfo.xml`: the AppStream data that Flathub's store page shows.
- The icons are `packages/tad-app/buildRes/icons`.

The app ID, `com.tadviewer.Tad`, matches the Linux package name and the website. It's separate from electron-builder's `appId` (`com.antonycourtney.tad`), which stays as it is.

## At each release

1. In the manifest, replace `VERSION` in the URL, and `SHA256` with the tarball's checksum (`shasum -a 256 tad-<version>.tar.bz2`).
2. In the metainfo, add a `<release version="…" date="YYYY-MM-DD"/>` (newest first).
3. If the UI changed, take the website's picture again (`QUICKSTART_SHOTS=1` in `packages/tad-app/e2e/quickstart-shots.e2e.ts`) and publish the site.

## Building it locally (on Linux)

```
flatpak install flathub org.freedesktop.Sdk//24.08 org.electronjs.Electron2.BaseApp//24.08
flatpak-builder --user --install --force-clean build-dir com.tadviewer.Tad.yml
flatpak run com.tadviewer.Tad
```

Check the metadata with `flatpak run --command=flatpak-builder-lint org.flatpak.Builder manifest com.tadviewer.Tad.yml` and `appstreamcli validate com.tadviewer.Tad.metainfo.xml`.

## Submitting

1. Flathub verifies the app ID's domain: it gives a token to put at `https://www.tadviewer.com/.well-known/org.flathub.VerifiedApps.txt`.
2. Fork [flathub/flathub](https://github.com/flathub/flathub), and on a branch from `new-pr` add the manifest, `tad.sh`, the desktop and metainfo files, and the icons. In the manifest, change the icons' `dir` source to their path there.
3. Open a pull request against `new-pr`, following [Flathub's submission guide](https://docs.flathub.org/docs/for-app-authors/submission).

## Not yet

- ARM (aarch64): there's no Linux arm64 release build yet ([#303](https://github.com/antonycourtney/tad/issues/303)).
- Files are opened by path, so the app has access to the home folder and removable media rather than only through the file chooser portal.
