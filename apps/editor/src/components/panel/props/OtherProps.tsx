import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LINK_KINDS, NOTE_SIZES, boardTweaks, linkTarget, sectionMembers, formatTime, setPropDefault, timeSpec, type TimeSpec, type BoardEntry, type DcDoc, type NoteEntry, type NoteFill, type PropSpec } from '@dc/core';
import { duplicateBoard, resetCrop, resizeBoard, scaleBoard, startCrop, updateBoard, updateNote } from '../../../actions';
import { SendToButtons } from '../../SendTo';
import { SizeRows } from '../SizeRows';
import { canvasOf, display, useStore } from '../../../store';
import { openLink } from '../../canvas/LinkCard';
import { deleteBoard, edit } from '../../../editEngine';
import { TEXT_COLORS, sizeOf } from '../../canvas/Item';
import { frames } from '../../canvas/frameBridge';
import { PauseFilled, PlayFilled } from '../../icons';
import { ColorField, Field, Row, Select, px, toLength } from '../fields';
import { Segmented } from '../../Segmented';
import { SidebarSection } from '../../../ui/sidebar';

// ---------------------------------------------------------------- artboard

export function BoardProps({ file, entry }: { file: string; entry: BoardEntry }) {
  const { t } = useTranslation();
  const n = (v: string) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : undefined);
  const lastScale = useStore((s) => s.lastScale);
  const applied =
    lastScale?.key === file && Math.round(lastScale.kx * 100) === Math.round(lastScale.ky * 100)
      ? Math.round(lastScale.kx * 100)
      : null;
  const scaleBy = (v: string) => {
    const pct = parseFloat(v);
    if (Number.isFinite(pct) && pct > 0) scaleBoard(file, pct / 100, pct / 100);
  };
  return (
    <>
      <SidebarSection dense className="sec" title={t('panel.board.title')}>
        <Row label={t('panel.field.name')}>
          <Field value={entry.title ?? ''} placeholder={file} numeric={false} onCommit={(v) => updateBoard(file, { title: v.trim() || undefined }, 'renamed')} label={t('panel.board.nameLabel')} />
        </Row>
        <Row label={t('panel.field.position')}>
          <Field value={String(entry.x)} onCommit={(v) => n(v) !== undefined && updateBoard(file, { x: n(v) }, 'moved')} label="X" pre="X" />
          <Field value={String(entry.y)} onCommit={(v) => n(v) !== undefined && updateBoard(file, { y: n(v) }, 'moved')} label="Y" pre="Y" />
        </Row>
        <SizeRows
          size={[entry.w, entry.h]}
          file={file}
          onResize={(w, h, scale) => resizeBoard(file, w, h, scale)}
        />
        <Row label={t('panel.board.scale')} title={entry.locked ? t('canvas.scale.locked') : t('panel.board.scaleHint')}>
          <Field key={applied ?? 'none'} value="" placeholder="100" unit="%" disabled={!!entry.locked} onCommit={scaleBy} label={t('panel.board.scale')} width={72} />
          <span className="hint">{applied ? t('panel.scale.now', { pct: applied, w: entry.w, h: entry.h }) : t('panel.scale.size', { w: entry.w, h: entry.h })}</span>
        </Row>
        <label className="check">
          <input type="checkbox" checked={!!entry.is_interactive} onChange={(e) => updateBoard(file, { is_interactive: e.currentTarget.checked || undefined }, 'interactive')} />
          {t('panel.board.interactive')}
        </label>
        <label className="check">
          <input type="checkbox" checked={entry.expand === 'fill'} onChange={(e) => updateBoard(file, { expand: e.currentTarget.checked ? 'fill' : undefined }, 'expand')} />
          {t('panel.board.fill')}
        </label>
      </SidebarSection>
      <div className="sec">
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn" onClick={() => duplicateBoard(file)}>
            {t('panel.board.duplicate')}
          </button>
          <button className="btn danger" onClick={() => void deleteBoard(file)}>
            {t('panel.board.delete')}
          </button>
        </div>
        <span className="hint">{t('panel.board.file', { file })}</span>
      </div>
      <SidebarSection dense className="sec" title={t('crossKind.menu')}>
        <SendToButtons page={file} />
      </SidebarSection>
    </>
  );
}

// ---------------------------------------------------------------- tweaks

/** Write one artboard's default for a prop, as the person's own change (`group` makes several one undo step). */
export function setBoardTweak(file: string, name: string, value: unknown, group?: number) {
  edit(file, (src) => setPropDefault(src, name, value).source, { actor: 'human', summary: `tweak ${name} → ${JSON.stringify(value)}`, ...(group ? { group } : {}) });
}

export function TweakField({ file, name, spec }: { file: string; name: string; spec: PropSpec }) {
  const setV = (value: unknown) => setBoardTweak(file, name, value);
  return <TweakControl name={name} spec={spec} value={spec.default} onSet={setV} />;
}

/** One tweak's control, by its editor: an artboard's own default, or what an embed of it sets. */
export function TweakControl({ name, label, spec, value: v, onSet: setV }: { name: string; label?: string; spec: PropSpec; value: unknown; onSet: (value: unknown) => void }) {
  const { t } = useTranslation();
  // the visible label may be an artboard's name; a screen reader still needs to hear which value
  const aria = label ? `${name}, ${label}` : name;
  let control: React.ReactElement;
  // a list (or any object) is edited on the artboard, row by row; as a text field it would be written back as one string
  if (v !== null && typeof v === 'object')
    return (
      <Row label={label ?? name}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: 1, minWidth: 0 }}>
          {Array.isArray(v) && <span>{t('panel.tweaks.list', { count: v.length })}</span>}
          <span className="hint">{t('panel.tweaks.listHint')}</span>
        </div>
      </Row>
    );
  switch (spec.editor) {
    case 'color':
      control = (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1, minWidth: 0 }}>
          {Array.isArray(spec.options) && (
            <div className="swatches">
              {(spec.options as string[]).map((o) => (
                <button key={o} style={{ background: o }} aria-label={o} aria-pressed={o === v} onClick={() => setV(o)} />
              ))}
            </div>
          )}
          <ColorField value={String(v ?? '')} onCommit={setV} label={aria} allowNone={false} />
        </div>
      );
      break;
    case 'enum':
      control = (
        <Select value={String(v)} options={(spec.options ?? []).map((o) => ({ value: String(o), label: String(o) }))} onChange={setV} label={aria} />
      );
      break;
    case 'boolean':
      control = (
        <label className="check">
          <input type="checkbox" checked={Boolean(v)} onChange={(e) => setV(e.currentTarget.checked)} /> {v ? t('panel.tweaks.on') : t('panel.tweaks.off')}
        </label>
      );
      break;
    case 'int':
    case 'float':
    case 'range':
      control = (
        <>
          {spec.editor === 'range' && (
            <input type="range" min={spec.min ?? 0} max={spec.max ?? 100} step={spec.step ?? 1} defaultValue={Number(v ?? 0)} key={String(v)} aria-label={aria} onPointerUp={(e) => setV(Number(e.currentTarget.value))} style={{ flex: 1 }} />
          )}
          <Field value={String(v ?? '')} label={aria} unit={spec.unit} onCommit={(s) => setV(spec.editor === 'int' ? parseInt(s, 10) : parseFloat(s))} width={spec.editor === 'range' ? 72 : undefined} />
        </>
      );
      break;
    default:
      control = <Field value={String(v ?? '')} label={aria} numeric={false} onCommit={setV} />;
  }
  return <Row label={label ?? name}>{control}</Row>;
}

export function Tweaks({ file, doc }: { file: string; doc: DcDoc }) {
  const { t } = useTranslation();
  const tweaks = boardTweaks(doc.props);
  const time = timeSpec(doc.props);
  return (
    <div className="sec">
      {time && <TimeScrub key={file} file={file} spec={time} />}
      {tweaks.length ? (
        tweaks.map(([k, s]) => <TweakField key={k} file={file} name={k} spec={s} />)
      ) : (
        <span className="hint">{t('panel.tweaks.empty')}</span>
      )}
    </div>
  );
}

/**
 * An artboard that moves with time (`$time`): look at it at any moment, or
 * play it. Only the frame on the canvas changes; the file keeps its still.
 */
function TimeScrub({ file, spec }: { file: string; spec: TimeSpec }) {
  const { t } = useTranslation();
  const span = spec.loop ?? Math.max(6000, spec.still * 2);
  const [at, setAt] = useState(spec.still);
  const [playing, setPlaying] = useState(false);
  const seek = (ms: number) => frames.get(file)?.contentWindow?.postMessage({ dcMotion: 'seek', t: ms, n: -1 }, '*');
  const atRef = useRef(at);
  atRef.current = at;
  useEffect(() => {
    if (!playing) return;
    const t0 = performance.now() - atRef.current;
    let raf = 0;
    const tick = () => {
      const ms = (performance.now() - t0) % span;
      setAt(Math.round(ms));
      seek(ms);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, span, file]);
  // back to the still when the panel goes
  useEffect(() => () => seek(spec.still), [file, spec.still]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Row label={t('panel.tweaks.time')}>
      <button className="tb" aria-label={playing ? t('panel.tweaks.pause') : t('panel.tweaks.play')} aria-pressed={playing} onClick={() => setPlaying(!playing)}>
        {playing ? <PauseFilled /> : <PlayFilled />}
      </button>
      <input
        type="range"
        min={0}
        max={span}
        step={10}
        value={at}
        aria-label={t('panel.tweaks.time')}
        onChange={(e) => {
          setPlaying(false);
          const ms = Number(e.currentTarget.value);
          setAt(ms);
          seek(ms);
        }}
        style={{ flex: 1, minWidth: 0 }}
      />
      <span className="faint" style={{ font: '11px var(--mono)', minWidth: 40, textAlign: 'right' }}>
        {formatTime(at)}
      </span>
    </Row>
  );
}

// ---------------------------------------------------------------- canvas items

const FILLS: (NoteFill | 'default')[] = ['default', 'gray', 'red', 'orange', 'green', 'teal', 'blue', 'purple', 'pink'];

/** A section: its name, its colour, and how much it holds (.design/canvas-sections.md). */
function SectionProps({ id, note }: { id: string; note: NoteEntry }) {
  const { t } = useTranslation();
  const held = useStore((s) => {
    const m = sectionMembers(canvasOf(s), id, { includeLocked: true });
    return m.boards.length + m.notes.length;
  });
  const up = (p: Partial<NoteEntry>, what = 'changed') => updateNote(id, p, what);
  return (
    <SidebarSection dense className="sec" title={t('panel.item.section')}>
      <Row label={t('panel.item.sectionName')}>
        <Field value={note.name ?? ''} onCommit={(v) => up({ name: v.trim() || undefined }, 'renamed')} label={t('panel.item.sectionName')} />
      </Row>
      <Row label={t('panel.field.noteFill')}>
        <div className="swatches">
          {FILLS.map((f) => (
            <button key={f} style={{ background: `var(--note-${f === 'default' ? 'gray' : f})` }} aria-label={t('panel.field.noteFillOf', { color: f })} aria-pressed={(note.color ?? 'default') === f} onClick={() => up({ color: f === 'default' ? undefined : f }, 'color')} />
          ))}
        </div>
      </Row>
      <p className="hint">{t('panel.item.sectionHolds', { count: held })}</p>
    </SidebarSection>
  );
}

/** A link card: where it goes and what kind of work it is; the card writes no title of its own. */
function LinkProps({ id, note }: { id: string; note: NoteEntry }) {
  const { t } = useTranslation();
  const up = (p: Partial<NoteEntry>, what = 'changed') => updateNote(id, p, what);
  const ok = !!linkTarget(note.href);
  return (
    <SidebarSection dense className="sec" title={t('panel.item.link')}>
      <Row label={t('panel.item.linkHref')}>
        <Field value={note.href ?? ''} onCommit={(v) => up({ href: v.trim() || undefined }, 'link')} label={t('panel.item.linkHref')} />
      </Row>
      <Row label={t('panel.item.linkKind')}>
        <Select
          value={note.linkKind ?? ''}
          options={[{ value: '', label: t('common.none') }, ...LINK_KINDS.map((k) => ({ value: k, label: t(`panel.item.linkKinds.${k}`) }))]}
          onChange={(v) => up({ linkKind: v || undefined }, 'link kind')}
          label={t('panel.item.linkKind')}
        />
      </Row>
      {!ok && <p className="hint">{t('panel.item.linkBroken')}</p>}
      {ok && (
        <button className="btn sm" onClick={() => openLink(note.href)}>
          {t('canvas.link.open')}
        </button>
      )}
    </SidebarSection>
  );
}

export function ItemProps({ id, note }: { id: string; note: NoteEntry }) {
  if (note.kind === 'section') return <SectionProps id={id} note={note} />;
  if (note.kind === 'link') return <LinkProps id={id} note={note} />;
  return <ShapeOrTextProps id={id} note={note} />;
}

function ShapeOrTextProps({ id, note }: { id: string; note: NoteEntry }) {
  const { t } = useTranslation();
  const up = (p: Partial<NoteEntry>, what = 'changed') => updateNote(id, p, what);
  const css = (k: string, v: string) =>
    updateNote(id, (n) => {
      const c = { ...(n.css ?? {}) };
      if (v.trim()) c[k] = v.trim();
      else delete c[k];
      n.css = c;
    }, k);
  const num = (v: string) => (Number.isFinite(Number(v)) && v.trim() ? Math.round(Number(v)) : undefined);
  const isText = !note.kind || note.kind === 'title1';
  const line = note.kind === 'line' || note.kind === 'arrow';
  return (
    <>
      {isText && (
        <SidebarSection dense className="sec" title={note.kind === 'title1' ? t('panel.item.title') : t('panel.item.note')}>
          <Row label={t('panel.field.fontSize')}>
            <Segmented
              value={(Object.entries(NOTE_SIZES).find(([, s]) => s === sizeOf(note))?.[0] ?? '') as 's'}
              label={t('panel.field.fontSize')}
              options={(Object.keys(NOTE_SIZES) as (keyof typeof NOTE_SIZES)[]).map((k) => ({ value: k, label: k.toUpperCase(), title: `${NOTE_SIZES[k]}px` }))}
              onChange={(k) => up({ size: NOTE_SIZES[k] }, 'size')}
            />
          </Row>
          <Row label={t('panel.field.fontStyle')}>
            <button className="ib" aria-pressed={note.kind === 'title1' ? note.bold !== false : !!note.bold} aria-label={t('panel.field.bold')} title={t('panel.field.bold')} onClick={() => up({ bold: note.kind === 'title1' ? note.bold === false : !note.bold }, 'bold')}>
              <b>B</b>
            </button>
            <button className="ib" aria-pressed={!!note.italic} aria-label={t('panel.field.italic')} title={t('panel.field.italic')} onClick={() => up({ italic: !note.italic }, 'italic')}>
              <i>I</i>
            </button>
          </Row>
          <Row label={t('panel.field.textColorRow')}>
            <div className="swatches">
              {Object.entries(TEXT_COLORS).map(([k, c]) => (
                <button key={k} style={{ background: c }} aria-label={t('panel.field.textColorOf', { color: k })} aria-pressed={(note.color ?? 'default') === k} onClick={() => up({ color: k === 'default' ? undefined : (k as NoteFill) }, 'color')} />
              ))}
            </div>
          </Row>
          {!note.kind && (
            <>
              <Row label={t('panel.field.noteFill')}>
                <div className="swatches">
                  {FILLS.map((f) => (
                    <button key={f} style={{ background: `var(--note-${f})` }} aria-label={t('panel.field.noteFillOf', { color: f })} aria-pressed={(note.fill ?? 'default') === f} onClick={() => up({ fill: f === 'default' ? undefined : f }, 'fill')} />
                  ))}
                </div>
              </Row>
              <Row label={t('panel.field.w')}>
                <Field value={String(note.w ?? 240)} onCommit={(v) => up({ w: Math.max(80, num(v) ?? 240) }, 'width')} label={t('panel.field.w')} unit="px" />
              </Row>
            </>
          )}
        </SidebarSection>
      )}
      {!isText && (
        <SidebarSection dense className="sec" title={line ? t('panel.item.lineSection') : t('panel.item.shapeSection')}>
          <Row label={t('panel.field.position')}>
            <Field value={String(note.x)} onCommit={(v) => num(v) !== undefined && up({ x: num(v) }, 'moved')} label="X" pre="X" />
            <Field value={String(note.y)} onCommit={(v) => num(v) !== undefined && up({ y: num(v) }, 'moved')} label="Y" pre="Y" />
          </Row>
          {line ? (
            <>
              <Row label={t('panel.item.endPoint')}>
                <Field value={String(note.x2 ?? note.x)} onCommit={(v) => num(v) !== undefined && up({ x2: num(v) }, 'moved')} label="X2" pre="X" />
                <Field value={String(note.y2 ?? note.y)} onCommit={(v) => num(v) !== undefined && up({ y2: num(v) }, 'moved')} label="Y2" pre="Y" />
              </Row>
              <Row label={t('panel.item.startCap')}>
                <Select
                  value={note.headStart ?? 'none'}
                  options={[
                    { value: 'none', label: t('common.none') },
                    { value: 'open', label: t('panel.item.openArrow') },
                    { value: 'filled', label: t('panel.item.filledArrow') },
                  ]}
                  onChange={(v) => up({ headStart: v === 'none' ? undefined : (v as 'open') }, 'head')}
                  label={t('panel.item.startCap')}
                />
              </Row>
              <Row label={t('panel.item.endCap')}>
                <Select
                  value={note.kind === 'arrow' ? (note.headEnd ?? 'filled') : 'none'}
                  options={[
                    { value: 'none', label: t('common.none') },
                    { value: 'open', label: t('panel.item.openArrow') },
                    { value: 'filled', label: t('panel.item.filledArrow') },
                  ]}
                  onChange={(v) =>
                    updateNote(id, (n) => {
                      n.kind = v === 'none' ? 'line' : 'arrow';
                      if (v === 'open') n.headEnd = 'open';
                      else delete n.headEnd;
                    }, 'head')
                  }
                  label={t('panel.item.endCap')}
                />
              </Row>
            </>
          ) : (
            <Row label={t('panel.field.size')}>
              <Field value={String(note.w ?? 0)} onCommit={(v) => {
                if (num(v) === undefined) return;
                if (note.kind === 'image' && note.crop && note.h) {
                  const w = Math.max(8, num(v)!);
                  up({ w, h: Math.max(8, Math.round((note.h * w) / (note.w || w))) }, 'resized');
                } else up({ w: Math.max(4, num(v)!) }, 'resized');
              }} label={t('panel.field.w')} pre="W" />
              <Field value={String(note.h ?? 0)} onCommit={(v) => {
                if (num(v) === undefined) return;
                if (note.kind === 'image' && note.crop && note.w) {
                  const h = Math.max(8, num(v)!);
                  up({ h, w: Math.max(8, Math.round((note.w * h) / (note.h || h))) }, 'resized');
                } else up({ h: Math.max(4, num(v)!) }, 'resized');
              }} label={t('panel.field.h')} pre="H" />
            </Row>
          )}
          {!line && note.kind !== 'pen' && (
            <Row label={t('panel.field.fill')}>
              <ColorField value={note.css?.background ?? ''} onCommit={(v) => css('background', v)} label={t('panel.field.fillColor')} />
            </Row>
          )}
          {note.kind === 'image' && (
            <Row label={t('panel.item.crop')}>
              <button className="btn sm" disabled={note.locked} title={note.locked ? t('canvas.crop.locked') : t('panel.item.cropHint')} onClick={() => startCrop(id)}>
                {note.crop ? t('panel.item.cropped') : t('panel.item.crop')}
              </button>
              {note.crop && (
                <button className="btn sm" onClick={() => resetCrop(id)}>
                  {t('panel.item.resetCrop')}
                </button>
              )}
            </Row>
          )}
          {(line || note.kind === 'pen') && (
            <Row label={t('panel.field.line')}>
              <ColorField value={note.css?.stroke ?? '#1d1d1b'} onCommit={(v) => css('stroke', v)} label={t('panel.field.lineColor')} allowNone={false} />
              <Field value={note.css?.['stroke-width'] ?? (line ? '2' : '3')} onCommit={(v) => css('stroke-width', v)} label={t('panel.field.lineWidth')} width={64} />
            </Row>
          )}
          {(note.kind === 'rect' || note.kind === 'image') && (
            <Row label={t('panel.field.radius')}>
              <Field value={px(note.css?.['border-radius'])} onCommit={(v) => css('border-radius', toLength(v))} label={t('panel.field.radius')} unit="px" />
            </Row>
          )}
          {!line && note.kind !== 'pen' && (
            <Row label={t('panel.field.border')}>
              <Field value={px(note.css?.['border-width'])} placeholder="0" onCommit={(v) => updateNote(id, (n) => {
                const c = { ...(n.css ?? {}) };
                if (v.trim() && v.trim() !== '0') {
                  c['border-width'] = toLength(v);
                  c['border-style'] ??= 'solid';
                  c['border-color'] ??= '#1d1d1b';
                } else {
                  delete c['border-width'];
                  delete c['border-style'];
                }
                n.css = c;
              }, 'border')} label={t('panel.field.borderWidth')} width={64} unit="px" />
              <ColorField value={note.css?.['border-color'] ?? ''} onCommit={(v) => css('border-color', v)} label={t('panel.field.borderColor')} />
            </Row>
          )}
          <Row label={t('panel.field.opacity')}>
            <Field value={note.css?.opacity ?? ''} placeholder="1" onCommit={(v) => css('opacity', v)} label={t('panel.field.opacity')} />
          </Row>
          {!line && (
            <Row label={t('panel.field.rotation')}>
              <Field value={note.rotate ? String(note.rotate) : ''} placeholder="0" onCommit={(v) => up({ rotate: num(v) || undefined }, 'rotated')} label={t('panel.field.rotationLabel')} unit="°" />
            </Row>
          )}
        </SidebarSection>
      )}
    </>
  );
}
