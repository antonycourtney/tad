/*
 * The formula bar (doc/direct-plan.md, phase 3), as in the mock-up: a new
 * calculated column's name and SQL expression, or an existing one's, above
 * the grid. The expression is checked as it's typed (DuckDB describes it,
 * after Tad's safety check), and once it checks, the grid shows it as a
 * preview column. Suggestions for columns and functions follow the caret,
 * and the status line says what the column holds, or what's wrong (with a
 * fix, when there's an obvious one).
 *
 * The expression is a one-line CodeMirror editor, for its syntax colours;
 * the suggestions are the mock-up's own list, not CodeMirror's.
 */
import * as React from "react";
import { mutableGet, StateRef } from "oneref";
import * as reltab from "reltab";
import { DUCKDB_ALLOWED_FUNCTIONS } from "reltab";
import { EditorSelection, EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap, placeholder as cmPlaceholder } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { PostgreSQL, sql as sqlLanguage } from "@codemirror/lang-sql";
import { tags } from "@lezer/highlight";
import { AppState } from "../../AppState";
import { FxState, ViewState } from "../../ViewState";
import * as calcActions from "../../calcActions";
import {
  autoNameFor,
  calcBaseQuery,
  dependents,
  ExprSummary,
  FX_ID,
  quoteId,
  referencedColumns,
  summarizeExpr,
  summaryText,
  uniqueName,
} from "../../calcColumns";
import { applyFix, friendlyError, FxError, precheck } from "../../formulaErrors";
import { argType, FNS, KW_ITEMS, mockType, scanAt } from "../../formulaDocs";
import { typeIcon } from "./typeIcon";
import { recordCountColumn } from "aggtree";

const CHECK_MS = 300;

// --- The editor ---

const highlight = HighlightStyle.define([
  { tag: tags.keyword, class: "tui-fx-kw" },
  { tag: [tags.string, tags.special(tags.string)], class: "tui-fx-str" },
  { tag: [tags.number, tags.bool, tags.null], class: "tui-fx-num" },
  { tag: tags.comment, class: "tui-fx-comment" },
  { tag: [tags.operator, tags.punctuation], class: "tui-fx-op" },
]);

/** The editor's keys, handled by the bar: true if it did something. */
interface KeyHandlers {
  enter(): boolean;
  tab(): boolean;
  up(): boolean;
  down(): boolean;
  escape(): boolean;
  force(): boolean;
}

interface EditorProps {
  value: string;
  caret: number;
  bad: boolean;
  placeholder: string;
  autoFocus: boolean;
  keys: React.MutableRefObject<KeyHandlers>;
  onChange: (value: string, caret: number) => void;
  onFocus: (focused: boolean) => void;
  viewRef: React.MutableRefObject<EditorView | null>;
}

/** The expression: a one-line CodeMirror editor. */
const ExprEditor: React.FC<EditorProps> = ({ value, caret, bad, placeholder, autoFocus, keys, onChange, onFocus, viewRef }) => {
  const host = React.useRef<HTMLDivElement>(null);
  const cb = React.useRef({ onChange, onFocus });
  cb.current = { onChange, onFocus };

  React.useEffect(() => {
    const oneLine = EditorState.transactionFilter.of((tr) => {
      if (!tr.docChanged || tr.newDoc.lines === 1) {
        return tr;
      }
      const text = tr.newDoc.toString().replace(/\n/g, " ");
      const head = Math.min(tr.newSelection.main.head, text.length);
      return [{ changes: { from: 0, to: tr.startState.doc.length, insert: text }, selection: EditorSelection.cursor(head) }];
    });
    const run = (k: keyof KeyHandlers) => () => keys.current[k]();
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        selection: EditorSelection.cursor(Math.min(caret, value.length)),
        extensions: [
          oneLine,
          Prec.highest(
            keymap.of([
              { key: "Enter", run: run("enter") },
              { key: "Tab", run: run("tab") },
              { key: "ArrowUp", run: run("up") },
              { key: "ArrowDown", run: run("down") },
              { key: "Escape", run: run("escape") },
              { key: "Ctrl-Space", run: run("force") },
            ])
          ),
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          sqlLanguage({ dialect: PostgreSQL }),
          syntaxHighlighting(highlight),
          cmPlaceholder(placeholder),
          EditorView.contentAttributes.of({
            id: "tad-fx",
            "aria-label": "Expression",
            "aria-autocomplete": "list",
            spellcheck: "false",
            autocorrect: "off",
            autocapitalize: "off",
          }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged || u.selectionSet) {
              cb.current.onChange(u.state.doc.toString(), u.state.selection.main.head);
            }
            if (u.focusChanged) {
              cb.current.onFocus(u.view.hasFocus);
            }
          }),
        ],
      }),
    });
    viewRef.current = view;
    if (autoFocus) {
      view.focus();
    }
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // The editor is made once; later values are dispatched to it (below).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A value set from outside (a fix, a suggestion): put it in the editor.
  React.useEffect(() => {
    const view = viewRef.current;
    if (view === null) {
      return;
    }
    const cur = view.state.doc.toString();
    if (cur !== value) {
      view.dispatch({
        changes: { from: 0, to: cur.length, insert: value },
        selection: EditorSelection.cursor(Math.min(caret, value.length)),
      });
    } else if (view.state.selection.main.head !== caret && caret <= value.length) {
      view.dispatch({ selection: EditorSelection.cursor(caret) });
    }
  }, [value, caret, viewRef]);

  return <div ref={host} className={"tui-fxexpr" + (bad ? " tui-bad" : "")} />;
};

// --- The bar ---

interface Suggestion {
  kind: "col" | "fn" | "kw";
  label: string;
  insert: string;
  caretAt?: number;
  /** A column's kind, or a function's return type (the mock-up's). */
  type: string;
  sqlType?: string;
  doc?: string;
  rank: number;
}

type Check =
  | { sql: string; state: "checking" }
  | { sql: string; state: "error"; error: FxError }
  | { sql: string; state: "ok"; type: string; summary: ExprSummary | null };

export interface FormulaBarProps {
  viewState: ViewState;
  stateRef: StateRef<AppState>;
}

export const FormulaBar: React.FC<FormulaBarProps> = ({ viewState, stateRef }) => {
  const fx = viewState.fx;
  if (fx === null) {
    return null;
  }
  return <Bar key={fx.seq} fx={fx} viewState={viewState} stateRef={stateRef} />;
};

const Bar: React.FC<{ fx: FxState; viewState: ViewState; stateRef: StateRef<AppState> }> = ({ fx, viewState, stateRef }) => {
  const [name, setName] = React.useState(fx.name);
  const [sql, setSql] = React.useState(fx.sql);
  const [caret, setCaret] = React.useState(fx.caret ?? fx.sql.length);
  const [focus, setFocus] = React.useState(!fx.focusName);
  const [tried, setTried] = React.useState(false);
  const [acIdx, setAcIdx] = React.useState(0);
  const [acClosed, setAcClosed] = React.useState(false);
  const [acForce, setAcForce] = React.useState(!!fx.acForce);
  const [autoName, setAutoName] = React.useState(!!fx.autoName);
  const [check, setCheck] = React.useState<Check | null>(null);
  const [samples, setSamples] = React.useState<{ [c: string]: string[] }>({});
  const viewRef = React.useRef<EditorView | null>(null);
  const nameRef = React.useRef<HTMLInputElement>(null);
  const checkSeq = React.useRef(0);
  const commitWhenChecked = React.useRef(false);

  const editing = fx.mode === "edit" ? fx.cid : null;
  const trimmed = sql.trim();
  const label = name.trim() || "new column";
  const labelRef = React.useRef(label);
  labelRef.current = label;

  // The columns the expression can use: all of them, but (for an edit) not
  // this column, or the ones calculated from it.
  const schema = viewState.baseSchema;
  const calcs = viewState.viewParams.calcColumns;
  const excluded = React.useMemo(
    () => (editing !== null ? new Set([editing, ...dependents(calcs, editing)]) : new Set<string>()),
    [editing, calcs]
  );
  const usable = React.useMemo(
    () =>
      schema.columns.filter(
        (c) => !(viewState.recordCount && c === recordCountColumn) && c !== FX_ID && !excluded.has(c)
      ),
    [schema, excluded, viewState.recordCount]
  );

  // The query the draft is described against:
  const draftBase = React.useCallback((): reltab.QueryExp => {
    const vs = mutableGet(stateRef).viewState;
    if (editing === null) {
      return vs.baseQuery;
    }
    return calcBaseQuery(
      vs.tableQuery,
      vs.viewParams.calcColumns.filter((c) => !excluded.has(c.id)),
      vs.calcErrors
    );
  }, [stateRef, editing, excluded]);

  // What can be found without the database:
  const local: FxError | null = React.useMemo(() => {
    if (!trimmed) {
      return null;
    }
    const pre = precheck(trimmed);
    if (pre !== null) {
      return pre;
    }
    if (editing !== null) {
      if (referencedColumns(trimmed, [editing]).length > 0) {
        return { msg: "A column can’t be calculated from itself." };
      }
      const later = referencedColumns(trimmed, Array.from(excluded).filter((c) => c !== editing));
      if (later.length > 0) {
        return { msg: `${later[0]} is calculated from this column, so it can’t be used here.` };
      }
    }
    return null;
  }, [trimmed, editing, excluded]);

  // Check the draft, a moment after typing stops; show it as the preview.
  React.useEffect(() => {
    const my = ++checkSeq.current;
    if (!trimmed || local !== null) {
      setCheck(null);
      calcActions.setFormulaPreview(fx.seq, null, stateRef);
      return;
    }
    setCheck((c) => (c !== null && c.sql === trimmed ? c : { sql: trimmed, state: "checking" }));
    const timer = setTimeout(async () => {
      const vs = mutableGet(stateRef).viewState;
      if (vs == null) {
        return;
      }
      const base = draftBase();
      const fail = (raw: string) => {
        setCheck({ sql: trimmed, state: "error", error: friendlyError(raw, trimmed, usable, DUCKDB_ALLOWED_FUNCTIONS) });
        calcActions.setFormulaPreview(fx.seq, null, stateRef);
        commitWhenChecked.current = false;
      };
      try {
        const d = await vs.dbc.describeExpr(base, trimmed);
        if (my !== checkSeq.current) {
          return;
        }
        if (d.error !== undefined) {
          fail(d.error);
          return;
        }
        const type = d.sqlType;
        calcActions.setFormulaPreview(fx.seq, { sql: trimmed, type, label: labelRef.current }, stateRef);
        setCheck({ sql: trimmed, state: "ok", type, summary: null });
        const kind = reltab.ensureDialectColumnType(vs.baseSchema.dialect, type).kind;
        const summary = await summarizeExpr(vs.dbc, base, trimmed, type, kind);
        if (my !== checkSeq.current) {
          return;
        }
        setCheck({ sql: trimmed, state: "ok", type, summary });
      } catch (e) {
        if (my === checkSeq.current) {
          fail(e instanceof Error ? e.message : String(e));
        }
      }
    }, CHECK_MS);
    return () => clearTimeout(timer);
  }, [trimmed, local, fx.seq, stateRef, draftBase, usable]);

  // The preview's header follows the name:
  React.useEffect(() => {
    if (check !== null && check.state === "ok") {
      calcActions.setFormulaPreview(fx.seq, { sql: check.sql, type: check.type, label }, stateRef);
    }
  }, [label, check, fx.seq, stateRef]);

  // Whether it can be added (or saved), and what's wrong with its name:
  const taken = React.useMemo(() => {
    const n = name.trim().toLowerCase();
    return !!n && schema.columns.some((c) => c !== FX_ID && c !== editing && c.toLowerCase() === n);
  }, [name, schema, editing]);
  const nameErr: "empty" | "taken" | null = !name.trim() ? "empty" : taken || name.trim() === FX_ID ? "taken" : null;
  const ok = check !== null && check.state === "ok" && check.sql === trimmed && local === null;
  const canCommit = ok && nameErr === null;

  const commit = React.useCallback(() => {
    if (check !== null && check.state === "checking" && check.sql === trimmed && nameErr === null) {
      commitWhenChecked.current = true; // as soon as it checks
      return;
    }
    if (!canCommit || check === null || check.state !== "ok") {
      setTried(true);
      return;
    }
    calcActions.commitFormula(fx.seq, name.trim(), check.sql, check.type, stateRef);
  }, [canCommit, check, trimmed, nameErr, fx.seq, name, stateRef]);

  React.useEffect(() => {
    if (commitWhenChecked.current && check !== null && check.state !== "checking") {
      commitWhenChecked.current = false;
      commit();
    }
  }, [check, commit]);

  const cancel = () => calcActions.closeFormula(stateRef);

  // A partial template's column is named from its expression, until a name is typed:
  const putSql = (next: string, at: number) => {
    setSql(next);
    setCaret(at);
    setAcIdx(0);
    setTried(false);
    if (autoName) {
      const n = autoNameFor(next);
      if (n !== null) {
        setName(uniqueName(n, schema.columns.filter((c) => c !== editing)));
      }
    }
  };

  // --- Suggestions (as in the mock-up) ---
  const ctx = scanAt(sql, Math.min(caret, sql.length));
  const call = ctx.call;
  const items: Suggestion[] = React.useMemo(() => {
    if (!focus || ctx.inString || acClosed || !(ctx.prefix || ctx.wants || acForce)) {
      return [];
    }
    const want = call ? argType(call) : ctx.numOp ? "num" : null;
    const fits = (t: string) =>
      !want || want === "any" || want === t || (want === "num" && (t === "int" || t === "dbl"));
    const qq = ctx.prefix.toLowerCase();
    const score = (n: string) => {
      const i = n.toLowerCase().indexOf(qq);
      return !qq ? 1 : i === 0 ? 2 : i > 0 ? 1 : 0;
    };
    const used = referencedColumns(sql, usable);
    let out: Suggestion[] = [];
    for (const c of usable) {
      if (score(c) > 0) {
        const t = mockType(schema.columnType(c).kind);
        const later = !qq && (/(^|_)id$/i.test(c) || used.includes(c)) ? 3 : 0;
        out.push({
          kind: "col",
          label: c,
          insert: quoteId(c),
          type: t,
          sqlType: schema.columnType(c).sqlTypeName,
          rank: score(c) + (fits(t) ? 10 : 0) + 0.5 - later,
        });
      }
    }
    if (qq || ctx.wants || acForce) {
      for (const f of Object.keys(FNS)) {
        if (!qq || f.startsWith(qq)) {
          const r = FNS[f].ret;
          out.push({
            kind: "fn",
            label: f,
            insert: f + "(",
            type: r,
            doc: FNS[f].doc,
            rank: score(f) + (fits(r === "same" || r === "common" || r === "first" ? "dbl" : r) ? 10 : 0),
          });
        }
      }
    }
    if (qq.length >= 2) {
      // DuckDB's other functions, after the ones the bar knows:
      const more = Array.from(DUCKDB_ALLOWED_FUNCTIONS)
        .filter((f) => f.startsWith(qq) && !FNS[f] && /^[a-z_][a-z0-9_]*$/.test(f))
        .sort((a, b) => a.length - b.length || a.localeCompare(b))
        .slice(0, 8);
      for (const f of more) {
        out.push({ kind: "fn", label: f, insert: f + "(", type: "any", rank: score(f) - 0.5 });
      }
    }
    if (qq) {
      for (const k of KW_ITEMS) {
        if (k.label.toLowerCase().startsWith(qq)) {
          out.push({ kind: "kw", label: k.label, insert: k.insert, caretAt: k.caretAt, type: "", doc: k.doc, rank: 0 });
        }
      }
    }
    out.sort((a, b) => b.rank - a.rank);
    out = out.slice(0, 8);
    if (out.length === 1 && out[0].label.toLowerCase() === qq) {
      out = [];
    }
    return out;
  }, [focus, ctx.inString, ctx.prefix, ctx.wants, ctx.numOp, acClosed, acForce, call, sql, usable, schema]);
  const hi = Math.min(acIdx, Math.max(0, items.length - 1));
  const highlighted = items[hi];

  const insert = (it: Suggestion) => {
    const next = sql.slice(0, ctx.ps) + it.insert + sql.slice(ctx.pe);
    putSql(next, ctx.ps + (it.caretAt !== undefined ? it.caretAt : it.insert.length));
    setAcClosed(it.kind === "col");
    setAcForce(false);
    viewRef.current?.focus();
  };

  // A column's first few values, for the suggestion's note:
  React.useEffect(() => {
    const c = highlighted?.kind === "col" ? highlighted.label : null;
    if (c === null || samples[c] !== undefined) {
      return;
    }
    let live = true;
    const vs = mutableGet(stateRef).viewState;
    const q = vs.baseQuery.filter(reltab.and().isNotNull(reltab.col(c))).project([c]);
    vs.dbc
      .evalQuery(q, 0, 40)
      .then((res) => {
        if (!live) {
          return;
        }
        const fmt = vs.viewParams.getColumnFormatter(vs.baseSchema, c);
        const seen: string[] = [];
        for (const r of res.rowData) {
          const s = fmt(r[c]) ?? String(r[c]);
          if (!seen.includes(s) && seen.length < 3) {
            seen.push(s);
          }
        }
        setSamples((m) => ({ ...m, [c]: seen }));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [highlighted, samples, stateRef]);

  // The editor's keys:
  const keys = React.useRef<KeyHandlers>(null as any);
  keys.current = {
    down: () => {
      if (items.length === 0) {
        return false;
      }
      setAcIdx((hi + 1) % items.length);
      return true;
    },
    up: () => {
      if (items.length === 0) {
        return false;
      }
      setAcIdx((hi - 1 + items.length) % items.length);
      return true;
    },
    tab: () => {
      if (items.length === 0) {
        return false;
      }
      insert(items[hi]);
      return true;
    },
    enter: () => {
      if (items.length > 0) {
        insert(items[hi]);
      } else {
        commit();
      }
      return true;
    },
    escape: () => {
      if (items.length > 0) {
        setAcClosed(true);
        setAcForce(false);
      } else {
        cancel();
      }
      return true;
    },
    force: () => {
      setAcForce(true);
      setAcClosed(false);
      return true;
    },
  };

  const onExprChange = (value: string, at: number) => {
    if (value !== sql) {
      putSql(value, at);
      setAcClosed(false);
      setAcForce(false);
    } else if (at !== caret) {
      setCaret(at);
    }
  };

  // --- The status line (as in the mock-up) ---
  const err: FxError | null = local ?? (check !== null && check.state === "error" && check.sql === trimmed ? check.error : null);
  const fmtValue = React.useCallback(
    (v: any) => {
      const p = viewState.fxPreview;
      if (p === null) {
        return String(v);
      }
      return p.params.getColumnFormatter(p.schema, p.id)(v) ?? String(v);
    },
    [viewState.fxPreview]
  );
  const summary = ok && check!.state === "ok" && check!.summary !== null ? summaryText(check!.summary, fmtValue) : null;
  const typeName = ok && check!.state === "ok" ? check!.type : "";
  const example = React.useMemo(() => {
    const nums = usable.filter((c) => ["integer", "real"].includes(schema.columnType(c).kind) && !/(^|_)id$/i.test(c));
    return nums.length >= 2 ? `${quoteId(nums[0])} / ${quoteId(nums[1])}` : "revenue / quantity";
  }, [usable, schema]);
  let stat: { text: string; ok?: boolean; err?: boolean; fix?: FxError["fix"] };
  if (!trimmed) {
    stat = { text: `Write an expression using the other columns, like ${example}. Ctrl+Space suggests columns and functions.` };
  } else if (err !== null && (!err.incomplete || !focus || tried)) {
    stat = { text: err.msg, err: true, fix: err.fix };
  } else if (err !== null) {
    stat = { text: err.msg, fix: err.fix };
  } else if (nameErr === "taken") {
    stat = { text: `There’s already a column called ${name.trim()}.`, err: true };
  } else if (!ok) {
    stat = { text: "Checking…" };
  } else if (nameErr === "empty") {
    stat = { text: (summary ?? typeName) + ". Name the column to add it.", ok: true };
  } else {
    stat = { text: typeName + (summary !== null ? " · " + summary : ""), ok: true };
  }
  // Inside a function's parentheses, the status line shows how to call it:
  const fnDoc = call !== null ? FNS[call.name.toLowerCase()] : undefined;
  const showSig = focus && fnDoc !== undefined && !stat.err;
  const fixNow = showSig ? undefined : stat.fix;

  // Where the suggestions go: under the word being typed.
  const acLeft = (() => {
    const view = viewRef.current;
    if (view === null || items.length === 0) {
      return 0;
    }
    const at = view.coordsAtPos(Math.min(ctx.ps, view.state.doc.length));
    const box = view.dom.getBoundingClientRect();
    return at ? Math.round(Math.max(0, Math.min(box.width - 380, at.left - box.left - 30))) : 0;
  })();

  const title = fx.mode === "edit" ? `Edit ${fx.cid}` : "New column";
  return (
    <div className="tad-ui tui-fxbar" role="group" aria-label={title}>
      <div className="tui-fxrow">
        <span className="tui-fxmark" aria-hidden="true">
          ƒx
        </span>
        <input
          id="tad-fx-name"
          ref={nameRef}
          className={"tui-fxin" + (nameErr === "taken" || (tried && nameErr === "empty") ? " tui-bad" : "")}
          style={{ width: 176, flex: "none" }}
          type="text"
          value={name}
          autoFocus={!!fx.focusName}
          onChange={(e) => {
            setName(e.target.value);
            setAutoName(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              viewRef.current?.focus();
            } else if (e.key === "Escape") {
              e.preventDefault();
              cancel();
            }
          }}
          aria-label="Column name"
          placeholder="Column name"
          spellCheck={false}
          autoComplete="off"
        />
        <span className="tui-fxeq" aria-hidden="true">
          =
        </span>
        <div className="tui-fxexprwrap">
          <ExprEditor
            value={sql}
            caret={caret}
            bad={!!stat.err}
            placeholder={`An expression, like ${example}`}
            autoFocus={!fx.focusName}
            keys={keys}
            onChange={onExprChange}
            onFocus={(f) => {
              setFocus(f);
              if (!f) {
                setAcForce(false);
              }
            }}
            viewRef={viewRef}
          />
          {items.length > 0 ? (
            <div className="tui-menu tui-fxac" role="listbox" aria-label="Suggestions" style={{ left: acLeft }}>
              {items.map((it, i) => (
                <button
                  key={it.kind + it.label}
                  type="button"
                  className={"tui-acrow" + (i === hi ? " tui-on" : "")}
                  role="option"
                  aria-selected={i === hi}
                  tabIndex={-1}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    insert(it);
                  }}
                  onMouseEnter={() => (i !== hi ? setAcIdx(i) : undefined)}
                >
                  <span className="tui-ticon">
                    {it.kind === "fn" ? (
                      <span className="tui-fnmark">ƒ</span>
                    ) : it.kind === "col" ? (
                      typeIcon(schema.columnType(it.label).kind)
                    ) : null}
                  </span>
                  <span className="tui-acname">{it.label}</span>
                  <span className="tui-acdet">{it.kind === "col" ? it.sqlType : it.kind === "fn" ? it.doc ?? "" : "keyword"}</span>
                </button>
              ))}
              {highlighted !== undefined && (highlighted.kind !== "fn" || FNS[highlighted.label]) ? (
                <div className="tui-acdoc">
                  <code>
                    {highlighted.kind === "fn"
                      ? FNS[highlighted.label].sig
                      : highlighted.kind === "col"
                      ? `${highlighted.label} · ${highlighted.sqlType}`
                      : highlighted.label}
                  </code>
                  <span>
                    {highlighted.kind === "fn"
                      ? FNS[highlighted.label].doc
                      : highlighted.kind === "col"
                      ? samples[highlighted.label] !== undefined
                        ? samples[highlighted.label].length > 0
                          ? "Like " + samples[highlighted.label].join(", ")
                          : "Every value is NULL"
                        : "…"
                      : highlighted.doc}
                  </span>
                </div>
              ) : null}
              <div className="tui-achead">↑ ↓ to choose · Tab or Enter to insert · Esc to close</div>
            </div>
          ) : null}
        </div>
        {stat.ok || (showSig && err === null && ok) ? (
          <span className="tui-fxtype" title="The type of the new column">
            → {typeName}
          </span>
        ) : null}
        <button type="button" className="tui-btn" onClick={cancel}>
          Cancel
        </button>
        <button type="button" className="tui-btn tui-primary" disabled={!canCommit} onClick={commit}>
          {fx.mode === "edit" ? "Save" : "Add column"}
        </button>
      </div>
      <div className={"tui-fxstat" + (stat.err && !showSig ? " tui-err" : "")} role="status">
        {stat.ok && !showSig ? (
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="var(--tui-ok)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: "none" }}>
            <path d="m3.5 8.5 3 3 6-7" />
          </svg>
        ) : null}
        {stat.err && !showSig ? (
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true" style={{ flex: "none" }}>
            <circle cx="8" cy="8" r="5.75" />
            <path d="M8 4.75v3.75M8 11h.01" />
          </svg>
        ) : null}
        {showSig ? (
          <>
            <code>{fnDoc!.sig}</code>
            <span className="tui-dim tui-fxstat-text">{fnDoc!.doc}</span>
          </>
        ) : (
          <span className="tui-fxstat-text">{stat.text}</span>
        )}
        {fixNow !== undefined ? (
          <button
            type="button"
            className="tui-fxfix"
            onClick={() => {
              const next = applyFix(sql, fixNow);
              putSql(next, fixNow.s + fixNow.text.length);
              viewRef.current?.focus();
            }}
          >
            {fixNow.label}
          </button>
        ) : null}
        {fx.mode === "edit" ? (
          <button
            type="button"
            className="tui-link tui-danger-link"
            style={{ marginLeft: "auto" }}
            onClick={() => calcActions.deleteCalcColumn(fx.cid!, stateRef)}
          >
            Delete column
          </button>
        ) : null}
      </div>
    </div>
  );
};
