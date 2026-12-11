import { dismissToast, useToastStore } from '../toasts';
import { ConfirmHost } from './ConfirmDialog';
import { ShortcutsHost } from './Shortcuts';
import { VersionHistoryHost } from './VersionHistory';

/**
 * The toast list and the dialogs it can open (confirm, keyboard shortcuts, version history).
 * Every surface — the portal and each kind's shell — draws the same one. The queue itself is
 * `toasts.ts`, outside the editor store.
 */
export function Toasts() {
  const toasts = useToastStore((s) => s.toasts);
  return (
    <>
      <ConfirmHost />
      <ShortcutsHost />
      <VersionHistoryHost />
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.text}
            {t.action && (
              <button
                className="toast-act"
                onClick={() => {
                  t.action!.run();
                  dismissToast(t.id);
                }}
              >
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
