import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AGENT_PERMISSION_CHOICES, agentPermissionMode } from '@dc/core';
import { PermissionModeSelect } from '@dc/ui/permission-mode';
import { editorQuery } from '../sdk/runtime';
import { choosePermissionMode, permissionModeLabel, permissionModeOf } from '../agentMode';

/**
 * The request's permission mode, where the request is written (.design/agent-scope.md): Tingly Box's
 * picker and words, `auto` by default. It is the run's only limit: Claude Code asks (an approval card)
 * when the mode says so. A change applies from the next request.
 */
export function PermissionMode() {
  const { t } = useTranslation();
  const project = editorQuery().get('p');
  const [mode, setMode] = useState(() => (project ? permissionModeOf(project) : 'auto'));
  if (!project) return null;
  return (
    <PermissionModeSelect
      className="permission-mode"
      value={mode}
      modes={AGENT_PERMISSION_CHOICES}
      labelOf={permissionModeLabel}
      label={t('prompt.permission.label')}
      title={t('prompt.permission.hint')}
      onChange={(m) => {
        const next = agentPermissionMode(m);
        choosePermissionMode(project, next);
        setMode(next);
      }}
    />
  );
}
