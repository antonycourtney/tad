# Publishing the viewer on npm

The packages that let other apps embed Tad's viewer ([#220](https://github.com/antonycourtney/tad/issues/220)). None is on npm yet; the names are free.

| Package | What it is | Depends on (peers) |
|---|---|---|
| `reltab` | The query layer | — |
| `aggtree` | Pivot trees | `reltab` |
| `reltab-duckdb` | The DuckDB driver, and file import | `reltab` |
| `reltab-fs` | The local file system as a data source | `reltab`, `reltab-duckdb` |
| `tadviewer` | The React component | `reltab`, `aggtree`, React 18 |

Each publishes `dist` and its README (`files` in its package.json), and builds itself first (`prepublishOnly`; `tadviewer` also cleans `dist`, which collects old files).

## Steps

1. Set the same version in each package's `package.json`, and in the peer ranges between them.
2. Build and test everything: `node tools/buildAll.js && npm test`.
3. Check what each would publish: `npm pack --dry-run -w reltab` (and so on).
4. Log in (`npm login`), then publish in dependency order:

   ```
   npm publish -w reltab
   npm publish -w aggtree
   npm publish -w reltab-duckdb
   npm publish -w reltab-fs
   npm publish -w tadviewer
   ```

5. Tag the release in git.

The other drivers (`reltab-bigquery`, `reltab-snowflake`, `reltab-sqlite`, `reltab-aws-athena`) are experimental and not part of this.
