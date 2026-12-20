import { describe, expect, it } from 'vitest';
import { acquireLease, leaseTtl, liveLeases, nextLeaseExpiry, releaseLease, renewLease, LEASE_MAX_MS, LEASE_TTL_MS } from '../src/agentLease';

describe('agent leases', () => {
  it('bounds the lifetime a request asks for', () => {
    expect(leaseTtl(undefined)).toBe(LEASE_TTL_MS);
    expect(leaseTtl(10)).toBe(1000);
    expect(leaseTtl(10 * 60_000)).toBe(LEASE_MAX_MS);
    expect(leaseTtl(4500.4)).toBe(4500);
  });
  it('gives one lease at a time, none while the built-in agent runs, and names its holder', () => {
    const a = acquireLease(null, { id: 'l1', participant: { id: 'tb', name: 'Tingly Box' }, ttlMs: 30_000, now: 1000, busy: false });
    expect(a).toEqual({ state: { leases: [{ id: 'l1', participant: { id: 'tb', name: 'Tingly Box' }, expiresAt: 31_000 }] }, lease: { id: 'l1', participant: { id: 'tb', name: 'Tingly Box' }, expiresAt: 31_000 } });
    expect(acquireLease(a.state, { id: 'l2', participant: null, ttlMs: 30_000, now: 2000, busy: false })).toMatchObject({ refused: 'projectBusy' });
    expect(acquireLease(null, { id: 'l3', participant: { id: 5 }, ttlMs: 30_000, now: 0, busy: true })).toMatchObject({ refused: 'projectBusy' });
    const anon = acquireLease(null, { id: 'l4', participant: { id: 5 }, ttlMs: 30_000, now: 0, busy: false });
    expect('lease' in anon && anon.lease.participant).toEqual({ id: 'agent' });
  });
  it('lets a lease run out unless renewed, and frees the project when released', () => {
    const { state } = acquireLease(null, { id: 'l1', participant: { id: 'x' }, ttlMs: 1000, now: 0, busy: false });
    expect(nextLeaseExpiry(state, 0)).toBe(1000);
    const renewed = renewLease(state, 'l1', 5000, 900);
    expect(renewed.lease?.expiresAt).toBe(5900);
    expect(liveLeases(renewed.state, 5000)).toHaveLength(1);
    expect(liveLeases(renewed.state, 5900)).toHaveLength(0);
    expect(renewLease(renewed.state, 'l1', 5000, 6000).lease).toBeNull();
    expect(acquireLease(renewed.state, { id: 'l2', participant: null, ttlMs: 1000, now: 6000, busy: false })).toHaveProperty('lease');
    expect(releaseLease(renewed.state, 'l1', 1000)).toEqual({ state: { leases: [] }, released: true });
    expect(releaseLease({ leases: [] }, 'l1', 1000).released).toBe(false);
  });
  it('keeps an in-process lease (ttl 0) until its holder releases it', () => {
    const { state } = acquireLease(null, { id: 'l1', participant: { id: 'host' }, ttlMs: 0, now: 0, busy: false });
    expect(liveLeases(state, 1e12)).toHaveLength(1);
    expect(nextLeaseExpiry(state, 0)).toBeNull();
    expect(renewLease(state, 'l1', 1000, 5).lease?.expiresAt).toBe(0);
  });
});
