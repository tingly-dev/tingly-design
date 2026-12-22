import { useEffect, useRef, useState, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { DEFAULT_BOARD_SIZE, templateOf, templatesOf, type ProjectKind } from '@dc/core';
import type { ApiClient, DesignSystemChoice, FolderInfo } from '@dc/core';
import type { TemplatesProps } from './TemplatePicker';
import { NAME_RE, freeName, slugOf } from '../../projectName';
import { readSizes, type Size } from '../motion/motionSizes';
import { applyNewOptions } from '@dc/editor-kit/newProject';
import { Dialog } from '../Dialog';
import { KINDS, KindIcon } from '@dc/portal/kinds';
import { KIND_NEW, type NewState } from './newKinds';
import { FolderPicker, showEnd, useShowEnd } from './FolderPicker';

/** A folder written as a full path (`~/…`, `/…`, `C:\…`) rather than a name in the projects folder. */
export const isFolderPath = (v: string) => /^(~($|[\\/])|\/|[A-Za-z]:[\\/])/.test(v);

/** The name of a project written as a full path directly inside the projects folder, else null. */
function insideProjects(value: string, projectsPath: string): string | null {
  const v = value.replace(/[\\/]+$/, '');
  const cut = Math.max(v.lastIndexOf('/'), v.lastIndexOf('\\'));
  const leaf = v.slice(cut + 1);
  return cut > 0 && v.slice(0, cut) === projectsPath.replace(/[\\/]+$/, '') && NAME_RE.test(leaf) ? leaf : null;
}

/** `parent` and `child` as one path, with the separator `parent` already uses. */
function joinPath(parent: string, child: string): string {
  return `${parent.replace(/[\\/]+$/, '')}${parent.includes('\\') && !parent.includes('/') ? '\\' : '/'}${child}`;
}

/** What the server says is at a typed path, asked once the typing pauses. */
export function useFolderInfo(client: ApiClient, path: string | null): FolderInfo | 'checking' | { error: string } | null {
  const [info, setInfo] = useState<FolderInfo | 'checking' | { error: string } | null>(null);
  useEffect(() => {
    if (!path) return setInfo(null);
    setInfo('checking');
    let live = true;
    const timer = setTimeout(() => {
      client.folder(path).then(
        (r) => live && setInfo(r),
        (e: Error) => live && setInfo({ error: e.message }),
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [client, path]);
  return info;
}

/** The project a new one goes inside of: a sub-project's location starts at that project's folder. */
export interface Under {
  name: string;
  /** its folder when it is kept outside the projects folder (`~/…`) */
  path?: string;
  title: string;
}

export interface NewDialogProps {
  initial: ProjectKind;
  taken: Set<string>;
  onClose: () => void;
  at?: string;
  under?: Under;
  /** the host allows a folder outside the projects folder (the server's `links`) */
  linksOn: boolean;
  /** the projects folder, for the location field and for telling a path kept inside it */
  projectsPath: string;
  /** unused: a new project always gets a repository of its own (.design/project-git.md); kept so hosts passing it still compile */
  projectsInRepo?: boolean;
}

interface FormProps extends NewDialogProps {
  client: ApiClient;
  projectName?: string;
  /** the template chooser; absent where the backend has no `templates` (Blank only) */
  templates?: ComponentType<TemplatesProps>;
  /** the standalone server's extensions beside templates (a repository, looks, systems); defaults to having templates */
  native?: boolean;
  allowData?: boolean;
  onCreated(name: string, warnings: string[]): void;
}

/** Both entry points share the fields, validation and submission. Only the standalone
 * adapter supplies the native extensions, including its sandbox-backed previews. */
export function CreateForm({ initial, taken, onClose, at, under, linksOn, projectsPath,
  client, projectName, allowData, templates: Templates, native, onCreated }: FormProps) {
  const fullOptions = native ?? !!Templates;
  const [partial, setPartial] = useState<{ name: string; errors: string[] }>();
  const [checkingData, setCheckingData] = useState(false);
  const [failure, setFailure] = useState('');
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const { t } = useTranslation();
  const [git, setGit] = useState(false);
  const [kind, setKind] = useState<ProjectKind>(initial);
  // '' is Blank; a template id starts the project from that template's files
  const [template, setTemplate] = useState('');
  const [title, setTitle] = useState('');
  // where the project goes and what its folder is called are two fields: the location starts at the projects
  // folder, the name follows the title; a full path written in the name field stands for both
  const [where, setWhere] = useState<string | null>(null);
  const [leaf, setLeaf] = useState<string | null>(at ?? null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  // a motion piece starts in the size last used (16:9 the first time)
  const [size, setSize] = useState<Size | null>(() => readSizes().last ?? [1920, 1080]);
  // Each visual kind keeps its own size when switching; the design system and data table are optional.
  const [systems, setSystems] = useState<{ name: string; title: string }[]>([]);
  const [designSystem, setDesignSystem] = useState<DesignSystemChoice>('');
  const [board, setBoard] = useState<Size | null>(DEFAULT_BOARD_SIZE);
  const [slideSize, setSlideSize] = useState<Size | null>([1920, 1080]);
  const [look, setLook] = useState('');
  const [dataFile, setDataFile] = useState<{ file: File; rows: number } | null>(null);
  const [dataError, setDataError] = useState('');
  const titleRef = useRef<HTMLInputElement>(null);
  // the title takes the focus as the dialog opens; React focuses it when the input mounts (the
  // dialog's box is mounted by MUI after this component's effects, so a ref effect would be too early)
  useEffect(() => {
    if (!fullOptions) return;
    client.projects().then((l) => setSystems(l.filter((p) => p.kind === 'design-system')), () => setSystems([]));
  }, [client, fullOptions]);
  // the folder is a field of its own: it follows the title, falls back to the type's name for a title with no
  // letters (Chinese, say), and steps aside for a name that is taken — until the person types in it (a name
  // keeps the project in projects/, a full path puts it there); clearing the field follows the title again
  const auto = freeName(slugOf(title) || kind, taken);
  // the default location is written out in full too, so every place reads the same; the projects folder
  // is just where it starts (a host that keeps projects to itself gets the bare name instead)
  const full = linksOn && !!projectsPath;
  const base = where ?? (under ? (under.path ?? joinPath(projectsPath, under.name)) : projectsPath);
  const leafValue = projectName ?? leaf ?? auto;
  const value = full ? (isFolderPath(leafValue) ? leafValue : joinPath(base.trim() || projectsPath, leafValue)) : leafValue;
  const inside = full ? insideProjects(value, projectsPath) : null;
  const name = inside ?? value;
  // a full path puts the project there; one directly in the projects folder is still a project of that name
  const path = linksOn && !inside && isFolderPath(value) ? value : null;
  const info = useFolderInfo(client, path);
  const state: NewState = { size, setSize, board, setBoard, slideSize, setSlideSize, look, setLook, designSystem, setDesignSystem, systems, dataFile, setDataFile, checkingData, setCheckingData, dataError, setDataError };
  const here = KIND_NEW[kind];
  const hasTemplates = !!Templates && templatesOf(kind).length > 0;
  const sizeBad = template ? false : here.bad(state);
  // a title a template filled in is the template's, not the person's: leaving the template clears it
  const sampleTitles = (k: ProjectKind) => new Set(templatesOf(k).map((d) => t(`templates.${d.root}.sampleTitle`)));
  // picking a template fills the title with its name until the person types their own
  const pickTemplate = (id: string) => {
    setTemplate(id);
    if (!id) {
      if (sampleTitles(kind).has(title)) setTitle('');
      return;
    }
    const def = templateOf(id);
    if (def) setTitle(t(`templates.${def.root}.sampleTitle`));
  };
  // a template belongs to one kind: switching kind starts over at Blank
  const pickKind = (k: ProjectKind) => {
    if (k === kind) return;
    if (sampleTitles(kind).has(title)) setTitle('');
    setKind(k);
    setTemplate('');
  };
  const problem = !name
    ? ''
    : path
      ? info === null || info === 'checking'
        ? ''
        : 'error' in info
          ? info.error
          : info.state === 'project'
            ? t('launcher.new.pathHasProject', { path: info.path })
            : info.state === 'busy'
              ? t('launcher.new.pathBusy', { path: info.path })
              : info.state === 'file'
                ? t('launcher.new.pathFile', { path: info.path })
                : ''
      : !NAME_RE.test(name)
        ? t(linksOn ? 'launcher.new.folderInvalidOrPath' : 'launcher.new.folderInvalid')
        : taken.has(name)
          ? t('launcher.new.folderTaken', { name })
          : '';
  // the folder the project will be in, as the server reads it once it has
  const shown = path && info && info !== 'checking' && !('error' in info) ? info.path : value;
  const whereRef = useShowEnd(base);
  const waiting = !!path && (info === null || info === 'checking');
  // a repository of its own from the start is offered unless the chosen folder already is one (a repository around it does not count)
  const inRepo = !!path && !!info && info !== 'checking' && !('error' in info) && !!info.repo;
  const offerGit = fullOptions && !inRepo && !waiting;
  const showOptions = fullOptions || (kind === 'dashboard' && allowData);
  const finish = async (made: string, warnings: string[]) => {
    if (showOptions && !template) warnings.push(...await applyNewOptions(client, made, here.after(state), t));
    if (!mounted.current) return;
    if (!fullOptions && warnings.length) {
      setPartial({ name: made, errors: warnings });
      setBusy(false);
    } else onCreated(made, warnings);
  };
  const submit = async () => {
    if (!name || problem || waiting || busy || sizeBad) return;
    setBusy(true);
    setFailure('');
    let result;
    try {
      result = await client.createProject(
        path ? { path } : name,
        title.trim() || (projectName ? t(`launcher.kind.${kind}.name`) : path ? path.split(/[\\/]/).filter(Boolean).pop() || kind : name),
        kind,
        template ? undefined : here.size(state),
        fullOptions ? { git: offerGit && git, look: template ? undefined : here.look(state), template: template || undefined } : template ? { template } : undefined,
      );
    } catch (err) {
      setBusy(false);
      setFailure(err instanceof Error ? err.message : String(err));
      return;
    }
    // Creation is committed. Never offer another POST for a failed optional step.
    const { name: made, gitError } = result;
    const warnings = gitError ? [t('launcher.new.gitFailed', { error: gitError })] : [];
    here.remember?.(state);
    await finish(made, warnings);
  };
  if (partial) {
    const open = () => onCreated(partial.name, partial.errors);
    return <Dialog label={t('launcher.new.created')} onClose={open} closable={!busy}>
      <div role="alert">{partial.errors.join(' ')}</div>
      <footer>
        <button className="btn" disabled={busy} onClick={open}>{t('common.open')}</button>
        <button className="btn primary" disabled={busy} onClick={() => { setBusy(true); void finish(partial.name, []); }}>{t('common.retry')}</button>
      </footer>
    </Dialog>;
  }
  return (
    <>
      <Dialog label={t('launcher.new.title')} className={hasTemplates ? 'tpl-wide' : undefined} closable={!busy} onClose={onClose} onSubmit={() => void submit()}>
        <div style={{ display: 'contents' }} inert={busy} onChange={() => setFailure('')}>
          <div className="kinds" role="radiogroup" aria-label={t('launcher.new.kind')}>
            {KINDS.map((k) => (
              <button type="button" key={k.kind} role="radio" aria-checked={kind === k.kind} data-kind={k.kind} className={`kopt t-${k.tone}`} onClick={() => pickKind(k.kind)}>
                <KindIcon kind={k.kind} size={16} />
                <span className="name">{t(`launcher.kind.${k.kind}.name`)}</span>
              </button>
            ))}
          </div>
          <p className="kblurb">{t(`launcher.kind.${kind}.blurb`)}</p>
          {Templates && <Templates kind={kind} value={template} onChange={pickTemplate} />}
          {under && (
            <p className="kblurb" data-under={under.name}>
              {t('launcher.sub.newUnder', { parent: under.title })}
            </p>
          )}
          <input ref={titleRef} autoFocus className="input" placeholder={t(`launcher.kind.${kind}.example`)} aria-label={t('launcher.new.titleField')} value={title} onChange={(e) => setTitle(e.target.value)} />
          {(fullOptions || kind !== 'design-system') && !template && here.Fields && <here.Fields key={kind} s={state} />}
          {showOptions && ((!template && here.Options) || offerGit) && (
            <div className="nopts" data-options={kind}>
              <span className="nopt-h">{t('launcher.new.options')}</span>
              {!template && here.Options && <here.Options s={state} />}
              {offerGit && (
                <label className="nopt nopt-check" data-git="">
                  <input type="checkbox" checked={git} onChange={(e) => setGit(e.target.checked)} />
                  <span>{t('launcher.new.git')}</span>
                  <span className="hint">{t('launcher.new.gitHint')}</span>
                </label>
              )}
            </div>
          )}
          {projectName === undefined && <div className="loc">
            {full && (
              <div className="loc-row">
                <span className="loc-label">{t('launcher.new.location')}</span>
                <span className="loc-field">
                  <input ref={whereRef} className="input mono" aria-label={t('launcher.new.location')} value={base} onChange={(e) => setWhere(e.target.value)} onBlur={showEnd} spellCheck={false} />
                  <button type="button" className="btn" data-browse="" onClick={() => setPicking(true)}>
                    {t('launcher.folder.browse')}
                  </button>
                </span>
              </div>
            )}
            <div className="loc-row">
              <span className="loc-label">{t('launcher.new.name')}</span>
              <span className="folder">
                {!full && <span className="pre">projects/</span>}
                <input className="input" aria-label={t('launcher.new.name')} placeholder={t('launcher.new.folderPlaceholder')} value={leafValue} onChange={(e) => setLeaf(e.target.value.trim() || null)} spellCheck={false} />
              </span>
            </div>
            {full && (
              <div className="where-hint" data-where={path ? 'path' : 'name'}>
                {t('launcher.new.pathFree', { path: shown })}
              </div>
            )}
          </div>}
        </div>
        <div className={`problem${problem || failure ? ' on' : ''}`} role="alert">
          {problem || failure}
        </div>
        <footer>
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button className="btn primary" type="submit" disabled={!name || !!problem || waiting || busy || sizeBad}>
            {t(`launcher.kind.${kind}.create`)}
          </button>
        </footer>
      </Dialog>
      {picking && <FolderPicker client={client} start={base.trim() || projectsPath} onClose={() => setPicking(false)} onPick={(p) => { setWhere(p); setPicking(false); }} />}
    </>
  );
}
