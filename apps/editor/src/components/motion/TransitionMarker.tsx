import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { easingTokenOf, magicPairsOf, sceneFile, TRANSITION_EASING, type motionTimeline } from '@dc/core';
import { parsed } from '../../store';
import { setSelection } from '../../selection';
import { Menu, MenuDivider, MenuHeading, MenuHint, MenuItem } from '../Menu';
import { MagicMove } from '../icons';

type Clip = ReturnType<typeof motionTimeline>['scenes'][number];

/**
 * The marker on a transition between two scene clips (`.design/motion-stack.md` §6): it covers
 * the overlap where both scenes are on screen. A magic move shows how many elements it carries;
 * opening it lists the pairs (by `data-match` or `id`), the elements it cannot carry and why, and
 * selects a pair's element in the arriving scene. The same marker reads in a viewer: without
 * `onSeek` nothing is selected.
 */
export function TransitionMarker(p: {
  from: Clip;
  to: Clip;
  scenes: Record<string, string>;
  format: string;
  formats: string[];
  rate: number;
  /** where the marker sits on the axis */
  left: string;
  width: string;
  onSeek?: (ms: number) => void;
}) {
  const { t } = useTranslation();
  const { from, to, scenes, format, formats, rate } = p;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const magic = from.transition.kind === 'magic';
  const outSrc = scenes[from.id];
  const inSrc = scenes[to.id];
  const pairs = useMemo(
    () => (magic && outSrc != null && inSrc != null ? magicPairsOf(parsed(outSrc), parsed(inSrc), format, formats) : null),
    [magic, outSrc, inSrc, format, formats],
  );
  const secs = (ms: number) => String(+(ms / rate / 1000).toFixed(2));
  const kind = t(`motion.transition.${from.transition.kind}`);
  const label = magic
    ? t('motion.marker.magicPairs', { count: pairs?.pairs.length ?? 0, next: to.id })
    : t('motion.marker.label', { kind, time: secs(from.transition.duration), next: to.id });
  const curve = easingTokenOf(from.transition.easing ?? TRANSITION_EASING);
  return (
    <>
      <button
        className={`mtrans${magic ? ' magic' : ''}${menu ? ' on' : ''}`}
        style={{ left: p.left, width: p.width }}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        title={label}
        data-trans={from.id}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setMenu({ x: r.left, y: r.bottom + 4 });
        }}
      >
        {magic && (
          <>
            <MagicMove />
            <b>{pairs?.pairs.length ?? 0}</b>
          </>
        )}
      </button>
      {menu && (
        <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)} label={label}>
          <MenuHeading>{t('motion.marker.heading', { from: from.id, to: to.id })}</MenuHeading>
          <MenuHint>
            {kind} · {t('motion.marker.length')} {secs(from.transition.duration)} s · {t('motion.marker.easing')} {curve}
          </MenuHint>
          {magic && pairs && (
            <>
              <MenuDivider />
              <MenuHeading>{t('motion.marker.pairs')}</MenuHeading>
              {pairs.pairs.length ? (
                pairs.pairs.map((pair) => (
                  <MenuItem
                    key={`${pair.by}:${pair.key}`}
                    label={`${pair.key}   ${pair.fromTag} → ${pair.toTag}`}
                    hint={t('motion.marker.pairShow', { key: pair.key, next: to.id })}
                    disabled={!p.onSeek}
                    onSelect={() => {
                      setMenu(null);
                      p.onSeek?.(to.start);
                      setSelection([{ kind: 'el', file: sceneFile(to.id), tid: pair.toTid }]);
                    }}
                  />
                ))
              ) : (
                <MenuHint faint>{t('motion.marker.none')}</MenuHint>
              )}
              {pairs.notes.length > 0 && (
                <>
                  <MenuHeading>{t('motion.marker.notes')}</MenuHeading>
                  {pairs.notes.map((n, i) => (
                    <MenuHint key={i} faint>
                      {n.scene === 'out' ? from.id : to.id}: {n.message}
                    </MenuHint>
                  ))}
                </>
              )}
              {pairs.pairs.length > 0 && <MenuHint faint>{t('motion.marker.rest')}</MenuHint>}
            </>
          )}
          {p.onSeek && (
            <>
              <MenuDivider />
              <MenuItem
                label={t('motion.marker.edit')}
                onSelect={() => {
                  setMenu(null);
                  p.onSeek?.(from.start);
                  setSelection([{ kind: 'board', file: sceneFile(from.id) }]);
                }}
              />
            </>
          )}
        </Menu>
      )}
    </>
  );
}
