/**
 * A host's agent working on a project without the editor's built-in run (.design/agent-host-integration.md
 * §6.3): it takes a lease, and while one is held the project is busy for everything that waits for an
 * agent (content and motion edits from outside, restoring a version, moving the project to the trash)
 * and its writes are credited to the agent. One lease at a time, and none while the built-in agent
 * runs. Pure: the backend keeps the state per project, passes the time in and sets the timer.
 */

export interface AgentLease {
  id: string;
  /** who holds it: an id the host chooses and the name it shows */
  participant: { id: string; name?: string };
  /** ms since the epoch; 0 for a lease held in the backend's own process, released by its holder */
  expiresAt: number;
}

export interface AgentLeases {
  leases: AgentLease[];
}

/** How long an HTTP lease lives without being renewed, by default and at most. */
export const LEASE_TTL_MS = 30_000;
export const LEASE_MAX_MS = 5 * 60_000;
const LEASE_MIN_MS = 1_000;

/** The lifetime a request asks for, within the bounds (a number of ms, or the default). */
export function leaseTtl(ms: unknown): number {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return LEASE_TTL_MS;
  return Math.min(LEASE_MAX_MS, Math.max(LEASE_MIN_MS, Math.round(ms)));
}

/** The leases still held at `now`. */
export function liveLeases(state: AgentLeases | null | undefined, now: number): AgentLease[] {
  return (state?.leases ?? []).filter((l) => l.expiresAt === 0 || l.expiresAt > now);
}

/** When the next held lease runs out, for the backend's timer (null when none expires). */
export function nextLeaseExpiry(state: AgentLeases | null | undefined, now: number): number | null {
  const times = liveLeases(state, now)
    .map((l) => l.expiresAt)
    .filter((t) => t > 0);
  return times.length ? Math.min(...times) : null;
}

export type LeaseAnswer = { state: AgentLeases; lease: AgentLease } | { state: AgentLeases; refused: 'projectBusy' };

/**
 * Take the project's lease. `busy` is whether the built-in agent runs on it now; `ttlMs` 0 asks for a
 * lease held in the backend's own process (no expiry). Refused while anyone else works on it.
 */
export function acquireLease(state: AgentLeases | null | undefined, input: { id: string; participant: { id?: unknown; name?: unknown } | null | undefined; ttlMs: number; now: number; busy: boolean }): LeaseAnswer {
  const leases = liveLeases(state, input.now);
  if (input.busy || leases.length) return { state: { leases }, refused: 'projectBusy' };
  const p = input.participant ?? {};
  const participant = { id: typeof p.id === 'string' && p.id ? p.id.slice(0, 80) : 'agent', ...(typeof p.name === 'string' && p.name ? { name: p.name.slice(0, 80) } : {}) };
  const lease = { id: input.id, participant, expiresAt: input.ttlMs === 0 ? 0 : input.now + input.ttlMs };
  return { state: { leases: [...leases, lease] }, lease };
}

/** Keep a held lease for another `ttlMs`; null when it has run out or was released. */
export function renewLease(state: AgentLeases | null | undefined, id: string, ttlMs: number, now: number): { state: AgentLeases; lease: AgentLease | null } {
  const leases = liveLeases(state, now);
  const held = leases.find((l) => l.id === id);
  if (!held) return { state: { leases }, lease: null };
  const lease = { ...held, expiresAt: held.expiresAt === 0 ? 0 : now + ttlMs };
  return { state: { leases: leases.map((l) => (l.id === id ? lease : l)) }, lease };
}

/** Give a lease back; `released` is false when it was not held (already run out, or never). */
export function releaseLease(state: AgentLeases | null | undefined, id: string, now: number): { state: AgentLeases; released: boolean } {
  const leases = liveLeases(state, now);
  return { state: { leases: leases.filter((l) => l.id !== id) }, released: leases.some((l) => l.id === id) };
}
