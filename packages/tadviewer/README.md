# tadviewer

The viewer of [Tad](https://www.tadviewer.com), as a React component: a fast grid for a table or SQL query, with sorting, filtering, pivots, column pivots, formats, colours, calculated columns and export. It runs its queries through [reltab](https://www.npmjs.com/package/reltab), so the rows stay in the database.

```tsx
import { TadViewerPane } from "tadviewer";

<TadViewerPane
  dsConn={dbc} // a reltab DataSourceConnection
  baseSqlQuery="SELECT * FROM orders"
  showRecordCount={true}
  showColumnHistograms={false}
  setLoadingCallback={(loading) => setLoading(loading)}
  onFilter={(filterExp) => console.log(filterExp.toSqlWhere(dialect))}
/>;
```

It needs React 18, and `reltab` and `aggtree` as peers. The component's CSS is included in the bundle. Embedded, it follows the host page for dark mode: set the class `tad-dark` on the root element, or call `followSystemAppearance()`.

The desktop app (`tad-app`) and the web app (`tadweb-app`) in the [Tad monorepo](https://github.com/antonycourtney/tad) are examples of its use. MIT licence.
