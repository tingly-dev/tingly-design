import { useEffect, type Dispatch, type SetStateAction } from 'react';
import { docEditor } from './DocEditor';

/**
 * Ask for a re-render on every editor transaction: the toolbar's active marks and the block bar's
 * block both read the editor's state and follow it this way. The caller keeps its own `force`
 * state; registering after the other hooks keeps the same effect order.
 */
export function useDocTransaction(force: Dispatch<SetStateAction<number>>): void {
  useEffect(() => {
    const e = docEditor.current;
    if (!e) return;
    const f = () => force((n) => n + 1);
    e.on('transaction', f);
    return () => {
      e.off('transaction', f);
    };
  });
}
