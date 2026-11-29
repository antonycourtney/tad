/*
 * A message at the bottom of the table, after a change that's easy to miss or
 * that changed many columns at once, with a button to undo it (or another
 * action). As in the mock-up's Direct boards. It goes after a while, when the
 * view changes again, or when dismissed.
 */
import * as React from "react";
import { X } from "./icons";
import { StateRef } from "oneref";
import { AppState, ToastState } from "../../AppState";
import * as actions from "../../actions";

/** How long a toast stays, unless the pointer is over it. */
export const TOAST_MS = 8000;

export interface ToastProps {
  toast: ToastState | null;
  stateRef: StateRef<AppState>;
}

export const Toast: React.FC<ToastProps> = ({ toast, stateRef }) => {
  const [hovered, setHovered] = React.useState(false);
  const id = toast?.id;
  const ms = toast?.ms ?? TOAST_MS;
  React.useEffect(() => {
    if (id == null || hovered) {
      return;
    }
    const timer = window.setTimeout(() => actions.dismissToast(stateRef, id), ms);
    return () => window.clearTimeout(timer);
  }, [id, ms, hovered, stateRef]);
  if (toast == null) {
    return null;
  }
  const act = () => {
    actions.dismissToast(stateRef, toast.id);
    if (toast.onAction) {
      toast.onAction();
    } else {
      actions.undoView(stateRef);
    }
  };
  return (
    <div
      className="tui-toast"
      role="status"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <span>{toast.text}</span>
      {toast.linkLabel && toast.onLink ? (
        <button type="button" className="tui-toast-action tui-toast-link" onClick={toast.onLink}>
          {toast.linkLabel}
        </button>
      ) : null}
      <button type="button" className="tui-toast-action" onClick={act}>
        {toast.actionLabel ?? "Undo"}
      </button>
      <button
        type="button"
        className="tui-toast-close"
        aria-label="Dismiss"
        onClick={() => actions.dismissToast(stateRef, toast.id)}
      >
        <X size={12} strokeWidth={1.8} />
      </button>
    </div>
  );
};
