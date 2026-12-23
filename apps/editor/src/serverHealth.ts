import { setSpaCapabilities } from './sdk/runtime';
import type { SurfaceDefinition } from '@dc/core';
import { useEffect, useState } from 'react';
import type { Health } from './api';
import { api } from './api';
import { serverDefault } from './theme';
import { serverLanguage } from './i18n';
import { setExperimental } from './experimental';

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

export function useServerHealth({ theme, language }: SurfaceDefinition): HealthProbe {
  const [result, setResult] = useState<HealthState>({ settled: false, health: null });
  useEffect(() => {
    api.health().then(
      (health) => {
        setSpaCapabilities(health.backendCapabilities, health.duplicateProject);
        setExperimental(health);
        serverDefault(theme ?? health.theme);
        serverLanguage(language ?? health.lang);
        setResult({ settled: true, health });
      },
      () => {
        setSpaCapabilities({});
        setResult({ settled: true, health: null });
      },
    );
  }, [theme, language]);
  return { ...result, setHealth: (health) => { setSpaCapabilities(health.backendCapabilities, health.duplicateProject); setExperimental(health); setResult((r) => ({ ...r, health })); } };
}
