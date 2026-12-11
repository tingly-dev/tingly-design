import { useStore } from '../store';
import { ConfirmHost } from './ConfirmDialog';
import { ShortcutsHost } from './Shortcuts';
import { VersionHistoryHost } from './VersionHistory';

/**
 * The toast list and the dialogs it can open (confirm, keyboard shortcuts, version history).
 * Every surface — the portal and each kind's shell — draws the same one.
 */
export function Toasts() {
  const toasts = useStore((s) => s.toasts);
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
                  useStore.setState((s) => ({ toasts: s.toasts.filter((x) => x.id !== t.id) }));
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
