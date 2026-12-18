import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { HIDE_ATTR, LOCK_ATTR, attr, getStyle } from '@dc/core';
import { useStore } from '../../../store';
import { editElement, newUndoGroup } from '../../../editEngine';
import { lockOf } from '../../../layerFlags';
import { selectedElements } from '../../../selection';
import { alignSelection, distributeSelection, placeSelection } from '../../../selectionCommands';
import {
  AlignBottom,
  AlignCenterH,
  AlignLeft,
  AlignMiddle,
  AlignRight,
  AlignTop,
  DistributeH,
  DistributeV,
  EyeOff,
  Lock,
  NoneI,
} from '../../icons';
import { ColorField, Field, Row, toLength } from '../fields';
import { SidebarSection } from '../../../ui/sidebar';
import { MotionStagger } from '../../motion/MotionPanel';

/**
 * The inspector for a multi-selection (`.design/multi-select.md`): one field
 * per property the selection shares, a value that differs shown as "Mixed",
 * and a change applied to every editable element as one undo step. Locked
 * elements stay in the count and are left untouched.
 */
export function MultiProps() {
  const { t } = useTranslation();
  const selected = useStore((s) => s.selected);
  const motion = useStore((s) => s.kind === 'motion');
  const files = useStore((s) => s.files);
  const els = useMemo(() => selectedElements(useStore.getState()), [selected, files]);
  const state = useStore.getState();
  const editable = els.filter((e) => !lockOf(state, { kind: 'el', file: e.file, tid: e.tid }));
  const locked = els.length - editable.length;

  const byFile = new Map<string, number[]>();
  for (const e of editable) byFile.set(e.file, [...(byFile.get(e.file) ?? []), e.tid]);

  const applyStyles = (set: Record<string, string | null>) => {
    const group = newUndoGroup();
    for (const [file, tids] of byFile) if (tids.length) editElement(file, tids.map((tid) => ({ kind: 'styles', tid, set })), 'human', group);
  };
  const applyAttr = (name: string) => {
    const group = newUndoGroup();
    for (const [file, tids] of byFile) if (tids.length) editElement(file, tids.map((tid) => ({ kind: 'attr', tid, name, value: '' })), 'human', group);
  };

  /** A value the editable elements share, and whether they differ. `''` means the source sets nothing. */
  const value = (props: string[]): { v: string; mixed: boolean } => {
    let seen: string | undefined;
    let mixed = false;
    for (const e of editable) {
      const cur = props.map((p) => getStyle(attr(e.el, 'style') ?? '', p) ?? '').find((x) => x !== '') ?? '';
      if (seen === undefined) seen = cur;
      else if (seen !== cur) mixed = true;
    }
    return { v: mixed ? '' : (seen ?? ''), mixed };
  };
  const ph = (x: { v: string; mixed: boolean }, fallback = '') => (x.mixed ? t('panel.multi.mixed') : fallback);
  const val = (x: { v: string; mixed: boolean }) => (x.mixed ? '' : x.v);

  const x = value(['left']);
  const y = value(['top']);
  const w = value(['width']);
  const h = value(['height']);
  const fill = value(['background', 'background-color']);
  const opacity = value(['opacity']);
  const radius = value(['border-radius']);
  const fontSize = value(['font-size']);
  const fontFamily = value(['font-family']);
  const textColor = value(['color']);
  const hasText = editable.some((e) => (getStyle(attr(e.el, 'style') ?? '', 'font-size') ?? '') !== '' || /^(P|H[1-6]|SPAN|A|BUTTON|LABEL)$/.test(e.el.tag.toUpperCase()));

  const num = (v: string) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : undefined;
  };

  return (
    <>
      <SidebarSection dense className="sec" title={t('panel.multi.title', { count: selected.length })}>
        <p className="hint" style={{ margin: 0 }}>
          {locked ? t('panel.multi.lockedSkipped', { count: locked }) : t('panel.multi.hint')}
        </p>
      </SidebarSection>

      <div className="sec">
        <div className="alignrow">
          <button className="ib" title={t('panel.el.align.left')} aria-label={t('panel.el.align.left')} disabled={editable.length < 2} onClick={() => alignSelection('x', 'start')}>
            <AlignLeft />
          </button>
          <button className="ib" title={t('panel.el.align.centerH')} aria-label={t('panel.el.align.centerH')} disabled={editable.length < 2} onClick={() => alignSelection('x', 'center')}>
            <AlignCenterH />
          </button>
          <button className="ib" title={t('panel.el.align.right')} aria-label={t('panel.el.align.right')} disabled={editable.length < 2} onClick={() => alignSelection('x', 'end')}>
            <AlignRight />
          </button>
          <button className="ib" title={t('panel.el.align.top')} aria-label={t('panel.el.align.top')} disabled={editable.length < 2} onClick={() => alignSelection('y', 'start')}>
            <AlignTop />
          </button>
          <button className="ib" title={t('panel.el.align.middle')} aria-label={t('panel.el.align.middle')} disabled={editable.length < 2} onClick={() => alignSelection('y', 'center')}>
            <AlignMiddle />
          </button>
          <button className="ib" title={t('panel.el.align.bottom')} aria-label={t('panel.el.align.bottom')} disabled={editable.length < 2} onClick={() => alignSelection('y', 'end')}>
            <AlignBottom />
          </button>
          <span style={{ width: 8 }} />
          <button className="ib" title={t('panel.multi.distributeH')} aria-label={t('panel.multi.distributeH')} disabled={editable.length < 3} onClick={() => distributeSelection('x')}>
            <DistributeH />
          </button>
          <button className="ib" title={t('panel.multi.distributeV')} aria-label={t('panel.multi.distributeV')} disabled={editable.length < 3} onClick={() => distributeSelection('y')}>
            <DistributeV />
          </button>
        </div>
      </div>

      {motion && <MotionStagger els={editable} />}

      <fieldset className="pset" disabled={!editable.length}>
        <SidebarSection dense className="sec" title={t('panel.field.position')}>
          <Row label={t('panel.field.position')}>
            <Field value={val(x)} placeholder={ph(x, '—')} onCommit={(v) => num(v) !== undefined && placeSelection({ x: num(v) })} label="X" pre="X" />
            <Field value={val(y)} placeholder={ph(y, '—')} onCommit={(v) => num(v) !== undefined && placeSelection({ y: num(v) })} label="Y" pre="Y" />
          </Row>
          <Row label={t('panel.field.size')}>
            <Field value={val(w)} placeholder={ph(w, '—')} onCommit={(v) => num(v) !== undefined && placeSelection({ w: num(v) })} label={t('panel.field.width')} pre={t('panel.field.w')} unit="px" />
            <Field value={val(h)} placeholder={ph(h, '—')} onCommit={(v) => num(v) !== undefined && placeSelection({ h: num(v) })} label={t('panel.field.height')} pre={t('panel.field.h')} unit="px" />
          </Row>
        </SidebarSection>

        <SidebarSection dense className="sec" title={t('panel.el.appearance')}>
          <Row label={t('panel.field.fill')} title={fill.mixed ? t('panel.multi.mixed') : undefined}>
            <ColorField value={val(fill)} onCommit={(v) => applyStyles({ background: v.trim() || null, 'background-color': null })} label={t('panel.field.fillColor')} />
            {fill.mixed && <span className="hint">{t('panel.multi.mixed')}</span>}
            {!fill.mixed && val(fill) && (
              <button className="ib" title={t('panel.el.removeFill')} aria-label={t('panel.el.removeFill')} onClick={() => applyStyles({ background: null, 'background-color': null })}>
                <NoneI />
              </button>
            )}
          </Row>
          <Row label={t('panel.field.opacity')}>
            <Field value={val(opacity)} placeholder={ph(opacity, '1')} onCommit={(v) => applyStyles({ opacity: v.trim() || null })} label={t('panel.field.opacity')} />
          </Row>
          <Row label={t('panel.field.radius')}>
            <Field value={val(radius)} placeholder={ph(radius, '0')} onCommit={(v) => applyStyles({ 'border-radius': v.trim() ? toLength(v) : null })} label={t('panel.field.radius')} unit="px" />
          </Row>
        </SidebarSection>

        {hasText && (
          <SidebarSection dense className="sec" title={t('panel.el.text')}>
            <Row label={t('panel.field.color')}>
              <ColorField value={val(textColor)} onCommit={(v) => applyStyles({ color: v.trim() || null })} label={t('panel.field.textColor')} allowNone={false} />
              {textColor.mixed && <span className="hint">{t('panel.multi.mixed')}</span>}
            </Row>
            <Row label={t('panel.field.fontSize')}>
              <Field value={val(fontSize)} placeholder={ph(fontSize, '—')} onCommit={(v) => applyStyles({ 'font-size': v.trim() ? toLength(v) : null })} label={t('panel.field.fontSize')} unit="px" />
            </Row>
            <Row label={t('panel.field.fontFamily')}>
              <Field value={val(fontFamily)} placeholder={ph(fontFamily, '—')} numeric={false} onCommit={(v) => applyStyles({ 'font-family': v.trim() || null })} label={t('panel.field.fontFamily')} />
            </Row>
          </SidebarSection>
        )}

        <div className="sec">
          <Row label={t('panel.multi.arrange')}>
            <button className="btn sm ghost" onClick={() => applyAttr(HIDE_ATTR)}>
              <EyeOff />
              {t('panel.layers.hide')}
            </button>
            <button className="btn sm ghost" onClick={() => applyAttr(LOCK_ATTR)}>
              <Lock />
              {t('panel.layers.lock')}
            </button>
          </Row>
        </div>
      </fieldset>
    </>
  );
}
