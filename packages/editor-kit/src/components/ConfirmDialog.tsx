import { create } from 'zustand';
import { useTranslation } from 'react-i18next';
import { Dialog } from './Dialog';

interface Ask {
  /** the question, as the dialog's title */
  label: string;
  /** what the button says; the delete wording by default */
  action?: string;
  /** the sentence under the title; the "cannot be undone" line by default */
  body?: string;
  resolve: (ok: boolean) => void;
}

const useAsk = create<{ ask: Ask | null }>(() => ({ ask: null }));

/**
 * Ask before something that cannot be brought back (a design system's binary assets: the editor
 * keeps no copy to restore them from). Anything Undo can restore is just done, with an Undo toast
 * (`undoRemove.ts`), so this is rare. Resolves true when confirmed; the window's `confirm()` is
 * not used, so the question has the editor's look, its keyboard and the language.
 */
export function askConfirm(label: string, action?: string, body?: string, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  useAsk.getState().ask?.resolve(false);
  return new Promise((resolve) => {
    const cancel = () => done(false);
    const done = (ok: boolean) => {
      // A replaced question must never dismiss its successor.
      if (useAsk.getState().ask !== ask) return;
      signal?.removeEventListener('abort', cancel);
      useAsk.setState({ ask: null });
      resolve(ok);
    };
    const ask = { label, action, body, resolve: done };
    signal?.addEventListener('abort', cancel);
    useAsk.setState({ ask });
  });
}

/** The one place a question from `askConfirm` is drawn; mounted once, next to the toasts. */
export function ConfirmHost() {
  const { t } = useTranslation();
  const ask = useAsk((s) => s.ask);
  if (!ask) return null;
  const done = ask.resolve;
  return (
    <Dialog
      label={ask.label}
      className="confirmdlg"
      onClose={() => done(false)}
      onSubmit={() => done(true)}
      actions={
        <>
          <button type="button" className="btn outline" onClick={() => done(false)}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="btn danger">
            {ask.action ?? t('common.delete')}
          </button>
        </>
      }
    >
      <p>{ask.body ?? t('common.item.cannotUndo')}</p>
    </Dialog>
  );
}
