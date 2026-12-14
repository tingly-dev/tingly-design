/** Public HTTP surface. Do not re-export the domain or iframe implementation. */
export { API_ROUTES, projectRoute } from './apiContract';
export type { ApiClient, ApiError, ApiAuth, Transport } from './apiContract';
export { backendSupports } from './apiTypes';
export type { BackendCapabilities, FileState, Health, ServerEvent } from './apiTypes';
export { projectActions } from './projectActions';
