/**
 * The permission mode the request bar sends with each request (.design/agent-scope.md): one per project,
 * remembered in this browser, `auto` until the person picks another, as in Tingly Box.
 */
import { agentPermissionMode, type AgentPermissionMode } from '@dc/core';
import { readPref, writePref } from './local';
import { t } from './i18n';

const key = (project: string) => `dc.agent.mode.${project}`;

/** The mode the project's next request runs in. */
export const permissionModeOf = (project: string): AgentPermissionMode => agentPermissionMode(readPref(key(project)) || undefined);

export const choosePermissionMode = (project: string, mode: AgentPermissionMode): void => writePref(key(project), mode);

/** A mode's words (Tingly Box's), the raw name for one this build has none for. */
export const permissionModeLabel = (mode: string): string => t(`prompt.permission.mode.${mode}`, { defaultValue: mode });
