/**
 * The embedding host's contract, as data the editor and the server can share: the
 * capability names a host may declare, the hello message and the shapes of the
 * messages this page understands. Pure, with no browser API and no protocol
 * version (that stays in apps/server/src/layout.ts). See .design/embedding-platform.md.
 */

/** What a host may offer to do instead of the browser; the editor opts in per capability. */
export const HOST_CAPABILITIES = ['saveFile', 'openExternal', 'notify', 'selection', 'runState', 'theme', 'language'] as const;
export type HostCapability = (typeof HOST_CAPABILITIES)[number];
export type HostCapabilities = Partial<Record<HostCapability, boolean>>;

/**
 * The product surface this frame is showing (`.design/suite-architecture.md` §2.5): the portal (the
 * home page), a console (one project in its editor), or a kind preview. `preview` is reserved for
 * the preview route; this version never reports it, and a host that asks for it learns the surface
 * it actually got from the next `ready`.
 */
export const SURFACES = ['portal', 'console', 'preview'] as const;
export type Surface = (typeof SURFACES)[number];

/** True for one of the surface names; anything else is treated as absent. */
export const isSurface = (value: unknown): value is Surface =>
  typeof value === 'string' && (SURFACES as readonly string[]).includes(value);

/** A host's hello: the contract version it speaks and what it offers to do. */
export interface HostHello {
  protocol: number;
  capabilities: HostCapabilities;
}

/** True for one of our capability names; anything else is never kept as data. */
export const isHostCapability = (value: unknown): value is HostCapability =>
  typeof value === 'string' && (HOST_CAPABILITIES as readonly string[]).includes(value);

/**
 * The hello worth keeping: a positive whole protocol and an object of capabilities.
 * Unknown capability names and values that are not literally `true` are dropped;
 * a malformed hello is null, so the host is treated as declaring nothing.
 */
export function parseHello(value: unknown): HostHello | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { protocol, capabilities } = value as { protocol?: unknown; capabilities?: unknown };
  if (typeof protocol !== 'number' || !Number.isInteger(protocol) || protocol < 1) return null;
  const declared: HostCapabilities = {};
  if (capabilities && typeof capabilities === 'object' && !Array.isArray(capabilities)) {
    for (const [name, on] of Object.entries(capabilities as Record<string, unknown>)) {
      if (on === true && isHostCapability(name)) declared[name] = true;
    }
  }
  return { protocol, capabilities: declared };
}

/** A message a host may send this page, as this version understands it. */
export type HostMessage =
  | { type: 'tingly-design:open'; project?: string | null; search?: string; surface?: unknown }
  | { type: 'tingly-design:set-theme'; theme?: unknown }
  | { type: 'tingly-design:set-language'; language?: unknown }
  | { type: 'tingly-design:hello'; protocol?: unknown; capabilities?: unknown };

const KNOWN = new Set<string>(['tingly-design:open', 'tingly-design:set-theme', 'tingly-design:set-language', 'tingly-design:hello']);

/** A message of a type this version handles; anything else (a newer host's addition) is ignored. */
export function isHostMessage(value: unknown): value is HostMessage {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const type = (value as { type?: unknown }).type;
  return typeof type === 'string' && KNOWN.has(type);
}
