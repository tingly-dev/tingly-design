/** Public HTTP surface. Do not re-export the domain or iframe implementation. */
export { API_ROUTES, projectRoute } from './apiContract';
export type { ApiClient, ApiError, ApiAuth, Transport, AgentSessionApi, DelegateEvent } from './apiContract';
export { backendSupports } from './apiTypes';
export type { BackendCapabilities, FileState, Health, ServerEvent } from './apiTypes';
export { projectActions } from './projectActions';
// The browser client's optional PNG worker (`DesignClient.pngWorker`, `DesignProvider`'s client) names these.
export type { PngTask, PngWorker } from './pngWorker';
// A host's own agent session (`DesignProvider`'s `agent`) names these.
export type { AgentDecision, AgentRequest } from './agentDecode';
export type { Turn } from './transcript';
// A host's project list filters and sorts with the launcher's own rules.
export { filterProjects, parseProjectSort, PROJECT_SORTS } from './launcherList';
export type { ProjectQuery, ProjectSort } from './launcherList';
