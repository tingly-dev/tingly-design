import { dismissToast, useToastStore } from '../toasts';
import { ConfirmHost } from './ConfirmDialog';

/**
 * The toast list and the confirm dialog it can open. Every surface — the portal and each kind's
 * shell — draws the same one. It reads `toasts.ts`, not the editor store, so the portal stays free
 * of editor state; the keyboard-shortcuts and version-history dialogs are the editor's own and are
 * mounted by the console shell.
 */
export function Toasts() {
  const toasts = useToastStore((s) => s.toasts);
  return (
    <>
      <ConfirmHost />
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
