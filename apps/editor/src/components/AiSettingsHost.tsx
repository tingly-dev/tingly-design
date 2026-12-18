import { useStore } from '../store';
import type { Health } from '../api';
import { AiSettings } from './AiSettings';

/**
 * The editor's host for the AI settings dialog: it reads the store's `aiSettingsOpen`, which the
 * project menu, the prompt bar's hint and the palette set. The portal has its own host, so the
 * dialog itself is store-free.
 */
export function AiSettingsHost() {
  const open = useStore((s) => s.aiSettingsOpen);
  if (!open) return null;
  return (
    <AiSettings
      onClose={() => useStore.setState({ aiSettingsOpen: false })}
      onSaved={(health: Health) => useStore.setState({ health })}
    />
  );
}
