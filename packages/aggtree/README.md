# aggtree

Pivot trees over [reltab](https://www.npmjs.com/package/reltab) queries: the grouped rows, subtotals and column pivots that [Tad](https://www.tadviewer.com) shows, built as SQL so the database does the work.

```ts
import * as aggtree from "aggtree";

const schema = await aggtree.getBaseSchema(dbc, baseQuery);
const tree = aggtree.vpivot(dbc, baseQuery, schema, ["region", "country"], null, true, [], null);
const res = await dbc.evalQuery(tree.getSortedTreeQuery(openPaths)); // openPaths: a PathTree
```

Part of the [Tad monorepo](https://github.com/antonycourtney/tad). MIT licence.
