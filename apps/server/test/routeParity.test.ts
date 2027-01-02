import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { API_ROUTES, projectRoute } from '@dc/core';
import { describe, expect, it } from 'vitest';

/**
 * Route parity (`.design/architecture-review-2026-12.md` R1): the contract's addresses, the Hono
 * routes the Node server registers and the net/http patterns the Go backend registers are read from
 * the source and checked against one list, `docs/integration/route-parity.json`. A route added to
 * either side that is not in the list, or listed in a class its sides do not match, fails here, so a
 * gap is a decision written down rather than something nobody noticed.
 *
 *   must          both sides, always (Go registers it whatever the host passes)
 *   hostOptional  both sides, but Go registers it only when the host supplies the named option
 *   nodeOnly      Node only, grouped by why (a reason key per group)
 *
 * Regenerate after a deliberate change with `ROUTE_PARITY_WRITE=1 pnpm --filter @dc/server test routeParity`
 * and then sort the new lines into their class by hand. Nothing here changes a route's behaviour.
 */

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const MANIFEST = join(ROOT, 'docs/integration/route-parity.json');

/** the Go file whose `register…` runs only when the host supplied the option */
const OPTION_FILE: Record<string, string> = { agent: 'agent.go', git: 'git.go', links: 'linked.go', scoreBank: 'score_bank.go' };

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}

/** `:p` and `{p}` are the same parameter; a wildcard tail and Go's `{rel...}` are the same tail */
function norm(path: string): string {
  return path.replace(/\{(\w+)\.\.\.\}/g, '*').replace(/:(\w+)/g, '{$1}').replace(/\{rel\}/g, '*');
}

/** `METHOD /path` → source file, for every route the Node server registers. */
function nodeRoutes(): Map<string, string> {
  const out = new Map<string, string>();
  for (const file of walk(join(ROOT, 'apps/server/src')).filter((f) => f.endsWith('.ts'))) {
    const text = readFileSync(file, 'utf8');
    const base = /const base = '([^']+)'/.exec(text)?.[1];
    for (const m of text.matchAll(/\b\w+\.(get|post|put|patch|delete)\(\s*(['"`])([^'"`]*)\2/g)) {
      let path = m[3]!;
      if (path.startsWith('${base}') && base) path = base + path.slice('${base}'.length);
      if (!path.startsWith('/') || path === '*') continue;
      out.set(`${m[1]!.toUpperCase()} ${norm(path)}`, file.slice(ROOT.length));
    }
  }
  return out;
}

/** `METHOD /path` → Go file, for every pattern the Go backend registers (a string literal "METHOD /api/…"). */
function goRoutes(): Map<string, string> {
  const out = new Map<string, string>();
  const dir = join(ROOT, 'go');
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.go') && !f.endsWith('_test.go'))) {
    const text = readFileSync(join(dir, name), 'utf8');
    for (const m of text.matchAll(/"((?:GET|POST|PUT|PATCH|DELETE) \/api\/[^"\s]*)"/g)) {
      const [method, path] = m[1]!.split(' ') as [string, string];
      out.set(`${method} ${norm(path)}`, name);
    }
  }
  return out;
}

interface Manifest {
  must: string[];
  hostOptional: Record<string, string[]>;
  nodeOnly: Record<string, string[]>;
}

const read = (): Manifest => JSON.parse(readFileSync(MANIFEST, 'utf8')) as Manifest;
const sorted = (xs: Iterable<string>) => [...xs].sort();
const flat = (m: Manifest) => [...m.must, ...Object.values(m.hostOptional).flat(), ...Object.values(m.nodeOnly).flat()];

describe('route parity: contract, Node and Go', () => {
  const node = nodeRoutes();
  const go = goRoutes();

  it('finds the routes it counts (guards the readers themselves)', () => {
    expect(node.size).toBeGreaterThan(90);
    expect(go.size).toBeGreaterThan(55);
    expect(node.get('POST /api/projects/{p}/png-worker/v1/draw')).toBeDefined();
    expect(go.get('GET /api/projects/{p}/events')).toBeDefined();
  });

  if (process.env.ROUTE_PARITY_WRITE) {
    it('writes the unclassified routes (ROUTE_PARITY_WRITE)', () => {
      const known = new Set(flat(read()));
      const added = sorted(new Set([...node.keys(), ...go.keys()])).filter((r) => !known.has(r));
      writeFileSync(join(ROOT, 'docs/integration/route-parity.unclassified.txt'), added.join('\n') + '\n');
    });
    return;
  }

  it('lists every route exactly once, and no route that does not exist', () => {
    const all = flat(read());
    expect(sorted(all.filter((r, i) => all.indexOf(r) !== i)), 'listed twice').toEqual([]);
    const real = new Set([...node.keys(), ...go.keys()]);
    expect(sorted(real).filter((r) => !all.includes(r)), 'registered but not in route-parity.json').toEqual([]);
    expect(sorted(all.filter((r) => !real.has(r))), 'in route-parity.json but registered nowhere').toEqual([]);
  });

  it('must: both sides register it, and Go does so unconditionally', () => {
    const m = read();
    expect(m.must.filter((r) => !node.has(r) || !go.has(r))).toEqual([]);
    const conditional = new Set(Object.values(OPTION_FILE));
    expect(m.must.filter((r) => conditional.has(go.get(r)!))).toEqual([]);
  });

  it('hostOptional: both sides register it, Go only behind the named option', () => {
    const m = read();
    expect(Object.keys(m.hostOptional).filter((k) => !OPTION_FILE[k])).toEqual([]);
    for (const [option, routes] of Object.entries(m.hostOptional)) {
      expect(routes.filter((r) => !node.has(r) || go.get(r) !== OPTION_FILE[option]), option).toEqual([]);
    }
  });

  it('nodeOnly: Go has no such route', () => {
    const m = read();
    for (const [why, routes] of Object.entries(m.nodeOnly)) expect(routes.filter((r) => go.has(r)), why).toEqual([]);
    expect(Object.values(m.nodeOnly).every((g) => g.length > 0)).toBe(true);
  });

  it('every contract address (API_ROUTES, projectRoute) is a route the Node server answers', () => {
    const addresses = [
      ...Object.values(API_ROUTES).map((f) => (f as (...a: string[]) => string)('x', 'x')),
      ...Object.values(projectRoute('x')).map((v) => (typeof v === 'function' ? (v as (...a: string[]) => string)('x', 'x') : v)),
    ].map((a) => '/' + String(a).split('?')[0]!.replace(/\.png$/, ''));
    const patterns = [...node.keys()].map((r) => r.split(' ')[1]!);
    const matches = (addr: string) =>
      patterns.some((p) => {
        const body = p.replace(/[.+?^$()|[\]\\]/g, '\\$&').replace(/\{\w+\}/g, '[^/]+').replace(/\*/g, '.*');
        const rx = new RegExp('^' + body + '$');
        // a base (`png-worker/v1`) is an address whose routes hang under it
        return rx.test(addr) || (p.endsWith('/*') && addr === p.slice(0, -1)) || p.replace(/\{\w+\}/g, 'x').startsWith(addr + '/');
      });
    expect(sorted(new Set(addresses.filter((a) => !matches(a))))).toEqual([]);
  });
});
