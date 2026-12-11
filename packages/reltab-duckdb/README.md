# reltab-duckdb

The [DuckDB](https://duckdb.org) driver for [reltab](https://www.npmjs.com/package/reltab), using `@duckdb/node-api`. It also imports files: CSV (sniffing the dialect, and reading non-UTF-8 files as Latin-1), Parquet, JSON, Avro, Excel, folders and globs of them, and opens SQLite and DuckDB database files.

```ts
import * as reltab from "reltab";
import * as reltabDuckDB from "reltab-duckdb";

const dbc = (await reltab.getConnection({ providerName: "duckdb", resourceId: ":memory:" })) as reltab.DbDataSource;
const driver = dbc.db as reltabDuckDB.DuckDBDriver;
const table = await reltabDuckDB.importFile(driver.db, "/data/orders.csv");
const res = await dbc.evalQuery(reltab.tableQuery(table)); // res.rowData
```

Part of the [Tad monorepo](https://github.com/antonycourtney/tad). MIT licence.
