import { useEffect, useState } from 'react';
import type { Health } from './api';
import { api } from './api';
import { serverDefault } from './theme';
import { serverLanguage, t } from './i18n';
import { toast } from './toasts';

/**
 * The health probe every surface makes: theme and language defaults, and the health a ready reports.
 * It lives outside the editor store so the portal can answer it without loading the editor.
 */
export interface HealthState {
  settled: boolean;
  health: Health | null;
}

export interface HealthProbe extends HealthState {
  /** replace the health on screen, such as after the AI settings saved and the server answered again */
  setHealth: (health: Health) => void;
}

export function useServerHealth(): HealthProbe {
  const [result, setResult] = useState<HealthState>({ settled: false, health: null });
  useEffect(() => {
    api.health().then(
      (health) => {
        serverDefault(health.theme);
        serverLanguage(health.lang);
        setResult({ settled: true, health });
      },
      () => {
        toast(t('errors.serverUnreachable'), 'error');
        setResult({ settled: true, health: null });
      },
    );
  }, []);
  return { ...result, setHealth: (health) => setResult((r) => ({ ...r, health })) };
}
