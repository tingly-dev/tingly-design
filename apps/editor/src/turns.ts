import { useMemo } from 'react';
import type { Turn } from '@dc/core';
import { useStore } from './store';
import { mergeTurns } from './turnsCore';

export { mergeTurns, turnOfDelegate, turnOfFast } from './turnsCore';

/** The turns the panel draws: the stored ones with this session's live runs on top. */
export function useTurns(): Turn[] {
  const stored = useStore((s) => s.turns);
  const delegates = useStore((s) => s.delegates);
  const fast = useStore((s) => s.fast);
  return useMemo(() => mergeTurns(stored, delegates, fast), [stored, delegates, fast]);
}
