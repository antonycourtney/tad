# reltab

A small relational algebra for building SQL queries in TypeScript, with drivers for several databases. It's the query layer of [Tad](https://www.tadviewer.com).

```ts
import * as reltab from "reltab";
import "reltab-duckdb"; // registers the DuckDB driver

const dbc = await reltab.getConnection({ providerName: "duckdb", resourceId: ":memory:" });
const q = reltab
  .tableQuery("orders")
  .filter(reltab.and().gt(reltab.col("quantity"), reltab.constVal(10)))
  .groupBy(["region"], ["quantity"])
  .sort([["quantity", false]]);
const res = await dbc.evalQuery(q); // res.schema, res.rowData
```

Drivers: [reltab-duckdb](https://www.npmjs.com/package/reltab-duckdb), and in this repository also BigQuery, Snowflake, SQLite and Athena (experimental).

Part of the [Tad monorepo](https://github.com/antonycourtney/tad). MIT licence.
