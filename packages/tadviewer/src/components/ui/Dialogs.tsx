/*
 * The new UI's dialogs (export, export progress, opening a table over a
 * changed view, and adding an S3 connection) and the loading overlay.
 */
import * as React from "react";
import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { StateRef } from "oneref";
import * as actions from "../../actions";
import {
  AppState,
  defaultParquetExportOptions,
  ExportFormat,
  ParquetExportOptions,
} from "../../AppState";
import { FolderOpen, X } from "./icons";
import type { DataSourceId } from "reltab";
import type { AwsProfileInfo, DataSourceHost } from "./DataSourcePanel";
import "./ui.css";
import { getNumberLocale } from "../../numberLocale";
import type { ExportWhat } from "../../viewExport";
import { normalizeLocation, recentLocations, rememberLocation } from "../../location";

const TadDialog: React.FC<{
  open: boolean;
  title: string;
  onClose?: () => void;
  /** The element to focus when it opens (by default, the first that can be). */
  initialFocus?: React.RefObject<HTMLElement>;
  children: React.ReactNode;
  footer: React.ReactNode;
}> = ({ open, title, onClose, initialFocus, children, footer }) => (
  <Dialog.Root open={open} onOpenChange={(o) => !o && onClose?.()}>
    <Dialog.Portal>
      <Dialog.Overlay className="tui-overlay" />
      <Dialog.Content
        className="tad-ui tui-dialog"
        aria-describedby={undefined}
        onOpenAutoFocus={(e) => {
          if (initialFocus?.current) {
            e.preventDefault();
            initialFocus.current.focus();
          }
        }}
        onEscapeKeyDown={(e) => !onClose && e.preventDefault()}
        onPointerDownOutside={(e) => e.preventDefault()}
      >
        <div className="tui-dialog-head">
          <Dialog.Title className="tui-dialog-title">{title}</Dialog.Title>
          {onClose ? (
            <Dialog.Close asChild>
              <button type="button" className="tui-iconbtn" aria-label="Close">
                <X size={14} strokeWidth={1.8} />
              </button>
            </Dialog.Close>
          ) : null}
        </div>
        <div className="tui-dialog-body">{children}</div>
        <div className="tui-dialog-foot">{footer}</div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
);

/** The number of rows to export, as text: those the filter keeps, or the grid's (#144). */
const exportRows = (appState: AppState): string => {
  const qv = appState.viewState?.queryView;
  const n = appState.exportWhat === "view" ? qv?.rowCount : qv?.filterRowCount;
  return n == null ? "" : n.toLocaleString(getNumberLocale(), { useGrouping: true });
};

const WHATS: [ExportWhat, string, string][] = [
  ["rows", "Filtered rows", "Every column of the rows that pass the filter."],
  [
    "view",
    "The view as shown",
    "The grid's rows and columns, in its order: a pivot's rows as they are open.",
  ],
];

const FORMATS: [ExportFormat, string][] = [
  ["parquet", "Parquet"],
  ["csv", "CSV"],
];

const COMPRESSIONS = ["uncompressed", "snappy", "gzip", "zstd"];

export const ExportDialog: React.FC<{
  appState: AppState;
  stateRef: StateRef<AppState>;
  onBrowseExportPath?: (exportFormat: ExportFormat) => void;
  onExportFile?: (
    exportFormat: ExportFormat,
    exportPath: string,
    parquetExportOptions: ParquetExportOptions,
    what: ExportWhat
  ) => void;
}> = ({ appState, stateRef, onBrowseExportPath, onExportFile }) => {
  const { exportBeginDialogOpen, exportPath, exportFormat, exportWhat } = appState;
  const [parquetOptions, setParquetOptions] = useState(defaultParquetExportOptions);
  const browseRef = React.useRef<HTMLButtonElement>(null);
  const exportRef = React.useRef<HTMLButtonElement>(null);
  const hasPath = exportPath != null && exportPath.length > 0;
  // After Choose… sets the path, Export is the next step:
  const choosing = React.useRef(false);
  React.useEffect(() => {
    if (choosing.current && hasPath) {
      choosing.current = false;
      exportRef.current?.focus();
    }
  }, [exportPath, hasPath]);
  const close = () => actions.setExportBeginDialogOpen(false, stateRef);
  const doExport = () => {
    if (hasPath) {
      close();
      onExportFile?.(exportFormat, exportPath, parquetOptions, exportWhat);
    }
  };
  return (
    <TadDialog
      open={exportBeginDialogOpen}
      title={`Export ${exportRows(appState)} rows`}
      onClose={close}
      initialFocus={hasPath ? exportRef : browseRef}
      footer={
        <>
          <button type="button" className="tui-btn" onClick={close}>
            Cancel
          </button>
          <button
            ref={exportRef}
            type="button"
            className="tui-btn tui-primary"
            disabled={!hasPath}
            onClick={doExport}
          >
            Export
          </button>
        </>
      }
    >
      <div className="tui-field">
        <span className="tui-field-label" id="tui-export-what">
          Export
        </span>
        <div className="tui-seg" role="group" aria-labelledby="tui-export-what">
          {WHATS.map(([w, label, tip]) => (
            <button
              key={w}
              type="button"
              className="tui-segb"
              aria-pressed={exportWhat === w}
              title={tip}
              onClick={() => actions.setExportWhat(w, stateRef)}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="tui-hint">{WHATS.find(([w]) => w === exportWhat)?.[2]}</span>
      </div>
      <div className="tui-field">
        <span className="tui-field-label" id="tui-export-format">
          File format
        </span>
        <div className="tui-seg" role="group" aria-labelledby="tui-export-format">
          {FORMATS.map(([f, label]) => (
            <button
              key={f}
              type="button"
              className="tui-segb"
              aria-pressed={exportFormat === f}
              onClick={() => actions.setExportFormat(f, stateRef)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <label className="tui-field">
        <span className="tui-field-label">Export to file</span>
        <span className="tui-row tui-flush">
          <input
            className="tui-input"
            type="text"
            value={exportPath ?? ""}
            spellCheck={false}
            onChange={(e) => actions.setExportPath(e.target.value, stateRef)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                doExport();
              }
            }}
          />
          <button
            ref={browseRef}
            type="button"
            className={"tui-btn" + (hasPath ? "" : " tui-primary")}
            onClick={() => {
              choosing.current = true;
              onBrowseExportPath?.(exportFormat);
            }}
          >
            <FolderOpen size={13} strokeWidth={1.8} /> Choose…
          </button>
        </span>
      </label>
      {exportFormat === "parquet" ? (
        <label className="tui-field">
          <span className="tui-field-label">Compression</span>
          <select
            className="tui-select"
            value={parquetOptions.compression}
            onChange={(e) => setParquetOptions({ compression: e.target.value as any })}
          >
            {COMPRESSIONS.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </TadDialog>
  );
};

export const ExportProgressDialog: React.FC<{
  appState: AppState;
  stateRef: StateRef<AppState>;
}> = ({ appState, stateRef }) => {
  const { exportPercent, exportPathBaseName } = appState;
  const busy = exportPercent < 1;
  const okRef = React.useRef<HTMLButtonElement>(null);
  const close = () => actions.setExportProgressDialogOpen(false, "", stateRef);
  React.useEffect(() => {
    if (!busy) {
      okRef.current?.focus();
    }
  }, [busy]);
  return (
    <TadDialog
      open={appState.exportProgressDialogOpen}
      title="Export"
      onClose={busy ? undefined : close}
      footer={
        <button
          ref={okRef}
          type="button"
          className="tui-btn tui-primary"
          disabled={busy}
          onClick={close}
        >
          OK
        </button>
      }
    >
      <p className="tui-dialog-text" role="status">
        {busy ? "Exporting" : "Exported"} {exportRows(appState)} rows to{" "}
        <b>{exportPathBaseName}</b>
        {busy ? "…" : "."}
      </p>
      <div
        className={"tui-progress" + (busy ? " tui-busy" : "")}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(exportPercent * 100)}
      >
        <span style={{ width: `${Math.max(4, exportPercent * 100)}%` }} />
      </div>
    </TadDialog>
  );
};

/** Asked when opening a table would replace a view that has changed. */
export const OpenTableDialog: React.FC<{
  open: boolean;
  onReplace: () => void;
  onNewWindow: () => void;
  onCancel: () => void;
}> = ({ open, onReplace, onNewWindow, onCancel }) => {
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  return (
    <TadDialog
      open={open}
      title="Open table"
      onClose={onCancel}
      initialFocus={cancelRef}
      footer={
        <>
          <button type="button" className="tui-btn" onClick={onReplace}>
            Replace this view
          </button>
          <button type="button" className="tui-btn" onClick={onNewWindow}>
            Open in a new window
          </button>
          <button
            ref={cancelRef}
            type="button"
            className="tui-btn tui-primary"
            onClick={onCancel}
          >
            Cancel
          </button>
        </>
      }
    >
      <p className="tui-dialog-text">
        This view has changes that aren't saved. Replacing it loses them.
      </p>
    </TadDialog>
  );
};

/** File › Open Location: an S3 or web address, or a path, typed or pasted. */
export const OpenLocationDialog: React.FC<{
  open: boolean;
  onOpen: (location: string) => void;
  onCancel: () => void;
}> = ({ open, onOpen, onCancel }) => {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const recent = React.useMemo(() => (open ? recentLocations() : []), [open]);
  React.useEffect(() => setError(null), [open, text]);
  const result = normalizeLocation(text);
  const submit = () => {
    if ("error" in result) {
      setError(result.error);
      return;
    }
    rememberLocation(result.location);
    onOpen(result.location);
  };
  // A link from the S3 console, say, is opened as its s3:// address:
  const opensAs = "location" in result && result.location !== text.trim() ? result.location : null;
  return (
    <TadDialog
      open={open}
      title="Open location"
      onClose={onCancel}
      initialFocus={inputRef}
      footer={
        <>
          <button type="button" className="tui-btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="tui-btn tui-primary" onClick={submit}>
            Open
          </button>
        </>
      }
    >
      <label className="tui-field">
        <span className="tui-field-label">S3 or web address, or a path</span>
        <input
          ref={inputRef}
          className="tui-input"
          type="text"
          list="tui-recent-locations"
          value={text}
          placeholder="s3://bucket/folder/file.parquet"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          onFocus={(e) => e.target.select()}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              submit();
            }
          }}
        />
        <datalist id="tui-recent-locations">
          {recent.map((r) => (
            <option key={r} value={r} />
          ))}
        </datalist>
      </label>
      {error !== null ? (
        <p className="tui-dialog-text tui-dialog-error">{error}</p>
      ) : opensAs !== null ? (
        <p className="tui-dialog-text tui-hint">Opens {opensAs}</p>
      ) : null}
      <p className="tui-dialog-text tui-hint">
        A file, or a pattern such as s3://bucket/folder/*.parquet to open many files as one table. Links copied
        from the S3 console work too.
      </p>
    </TadDialog>
  );
};

/** Why something didn't work (such as opening a table, #265), with OK. */
export const ErrorDialog: React.FC<{
  error: { title: string; message: string } | null;
  onClose: () => void;
}> = ({ error, onClose }) => {
  const okRef = React.useRef<HTMLButtonElement>(null);
  return (
    <TadDialog
      open={error !== null}
      title={error?.title ?? ""}
      onClose={onClose}
      initialFocus={okRef}
      footer={
        <button ref={okRef} type="button" className="tui-btn tui-primary" onClick={onClose}>
          OK
        </button>
      }
    >
      <p className="tui-dialog-text tui-dialog-error">{error?.message}</p>
    </TadDialog>
  );
};

/** Covers the grid while a query takes a while. */
export const LoadingOverlay: React.FC<{ embedded: boolean }> = ({ embedded }) => (
  <div className="tad-ui tui-loading" role="status" aria-label="Loading">
    {embedded ? null : <span className="tui-spinner" />}
  </div>
);

/**
 * Data sources' "+": an S3 connection, listing the buckets an AWS profile
 * can see (or one bucket or folder), whose files are opened with that
 * profile's credentials. The profiles are those in ~/.aws/config and
 * ~/.aws/credentials, read afresh each time it opens.
 */
export const AddS3ConnectionDialog: React.FC<{
  open: boolean;
  host: DataSourceHost;
  onClose: () => void;
  onAdded: (sourceId: DataSourceId) => void;
}> = ({ open, host, onClose, onAdded }) => {
  const [profiles, setProfiles] = useState<AwsProfileInfo[] | null>(null);
  const [readError, setReadError] = useState<string | undefined>(undefined);
  const [profile, setProfile] = useState("");
  const [path, setPath] = useState("");
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const selectRef = React.useRef<HTMLSelectElement>(null);
  React.useEffect(() => {
    if (!open) {
      return;
    }
    let live = true;
    setProfiles(null);
    setReadError(undefined);
    setError(undefined);
    setPath("");
    host
      .awsProfiles()
      .then((res) => {
        if (live) {
          setProfiles(res.profiles);
          setReadError(res.error);
          // (the one chosen last time, if it's still there, or else the first with credentials)
          const first = res.profiles.find((x) => x.hasCredentials !== false) ?? res.profiles[0];
          setProfile((p) => (res.profiles.some((x) => x.name === p) ? p : first?.name ?? ""));
          setTimeout(() => selectRef.current?.focus(), 0);
        }
      })
      .catch((err) => {
        if (live) {
          setProfiles([]);
          setReadError(String(err?.message ?? err));
        }
      });
    return () => {
      live = false;
    };
  }, [open]);
  const selected = profiles?.find((p) => p.name === profile);
  const add = async () => {
    if (selected === undefined || busy) {
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const res = await host.addS3Connection({ profile: selected.name, path: path.trim() || undefined });
      if (res.sourceId !== undefined && res.error === undefined) {
        onAdded(res.sourceId);
      } else {
        setError(res.error ?? "Tad couldn't add it.");
      }
    } catch (err) {
      setError(String((err as any)?.message ?? err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <TadDialog
      open={open}
      title="Add an S3 connection"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="tui-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="tui-btn tui-primary"
            disabled={selected === undefined || busy}
            onClick={add}
          >
            Add
          </button>
        </>
      }
    >
      <label className="tui-field">
        <span className="tui-field-label">AWS profile</span>
        {profiles === null ? (
          <span className="tui-hint">Reading your AWS profiles…</span>
        ) : profiles.length === 0 ? (
          <span className="tui-hint">
            There are no AWS profiles in ~/.aws/config or ~/.aws/credentials.
            {readError ? ` (${readError})` : ""}
          </span>
        ) : (
          <select
            ref={selectRef}
            className="tui-select tui-wide"
            value={profile}
            onChange={(e) => setProfile(e.target.value)}
          >
            {profiles.map((p) => (
              <option key={p.name} value={p.name}>
                {p.detail ? `${p.name} \u2014 ${p.detail}` : p.name}
              </option>
            ))}
          </select>
        )}
      </label>
      <label className="tui-field">
        <span className="tui-field-label">Bucket or folder (optional)</span>
        <span className="tui-row tui-flush">
          <input
            className="tui-input"
            type="text"
            value={path}
            placeholder="All its buckets, or s3://bucket/folder/"
            spellCheck={false}
            onChange={(e) => setPath(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                add();
              }
            }}
          />
        </span>
      </label>
      <p className="tui-hint tui-dialog-note">
        Files opened from it are read with this profile's credentials. Profiles are set up with the AWS CLI:{" "}
        <code>aws configure sso</code> for IAM Identity Center, or <code>aws configure --profile NAME</code> for
        access keys.
      </p>
      {error !== undefined ? (
        <p className="tui-dialog-text tui-dialog-error" role="alert">
          {error}
        </p>
      ) : null}
    </TadDialog>
  );
};
