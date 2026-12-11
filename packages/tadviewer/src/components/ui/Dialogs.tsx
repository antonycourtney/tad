/*
 * The new UI's dialogs (export, export progress, opening a table over a
 * changed view, and adding to Data sources) and the loading overlay.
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
 * profile's credentials; or, where the app can, a local folder. The profiles
 * are those in ~/.aws/config and ~/.aws/credentials, read afresh each time
 * it opens.
 */
export const AddDataSourceDialog: React.FC<{
  open: boolean;
  host: DataSourceHost;
  onClose: () => void;
  onAdded: (sourceId: DataSourceId) => void;
}> = ({ open, host, onClose, onAdded }) => {
  const canAddFolder = host.addLocalFolder !== undefined;
  const [kind, setKind] = useState<"s3" | "folder">("s3");
  const [folder, setFolder] = useState("");
  const folderRef = React.useRef<HTMLInputElement>(null);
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
    setFolder("");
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
  const ready = kind === "folder" ? folder.trim() !== "" : selected !== undefined;
  const add = async () => {
    if (!ready || busy) {
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const res =
        kind === "folder" && host.addLocalFolder
          ? await host.addLocalFolder(folder.trim())
          : await host.addS3Connection({ profile: selected!.name, path: path.trim() || undefined });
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
      title={canAddFolder ? "Add to Data sources" : "Add an S3 connection"}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="tui-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="tui-btn tui-primary" disabled={!ready || busy} onClick={add}>
            Add
          </button>
        </>
      }
    >
      {canAddFolder ? (
        <div className="tui-field">
          <div className="tui-seg" role="group" aria-label="What to add">
            {(
              [
                ["s3", "Amazon S3"],
                ["folder", "Local folder"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                className="tui-segb"
                aria-pressed={kind === k}
                onClick={() => {
                  setKind(k);
                  setError(undefined);
                  setTimeout(() => (k === "folder" ? folderRef.current : selectRef.current)?.focus(), 0);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {kind === "folder" ? (
        <>
          <label className="tui-field">
            <span className="tui-field-label">Folder</span>
            <span className="tui-row tui-flush">
              <input
                ref={folderRef}
                className="tui-input"
                type="text"
                value={folder}
                placeholder="~/data"
                spellCheck={false}
                onChange={(e) => setFolder(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    add();
                  }
                }}
              />
              {host.chooseFolder ? (
                <button
                  type="button"
                  className="tui-btn"
                  onClick={async () => {
                    const chosen = await host.chooseFolder!();
                    if (chosen) {
                      setFolder(chosen);
                    }
                  }}
                >
                  <FolderOpen size={13} strokeWidth={1.8} /> Choose…
                </button>
              ) : null}
            </span>
          </label>
          <p className="tui-hint tui-dialog-note">
            Its folders and the files Tad opens are listed in Data sources, and it's kept there for next time.
          </p>
        </>
      ) : (
        <>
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
        </>
      )}
      {error !== undefined ? (
        <p className="tui-dialog-text tui-dialog-error" role="alert">
          {error}
        </p>
      ) : null}
    </TadDialog>
  );
};
