import { askConfirm as ask } from '@dc/editor-kit/components/ConfirmDialog';
import { useStore } from '../store';

// The project owns the question, not ConfirmHost (also mounted by loading screens and the portal).
export function askConfirm(label: string, action?: string, body?: string): Promise<boolean> {
  const { project } = useStore.getState();
  if (!project) return Promise.resolve(false);
  const controller = new AbortController();
  const unsubscribe = useStore.subscribe((state) => {
    if (state.project !== project) controller.abort();
  });
  return ask(label, action, body, controller.signal).finally(unsubscribe);
}
