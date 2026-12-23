import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MarkdownDocument } from '../docs/MarkdownDocument';
import { MarkdownConflict, type MarkdownSource } from '../../markdownFile';
import { toast } from '../../toasts';
import { canChange } from '@dc/core';
import { editability } from '../../editability';

/**
 * A Markdown file opened on its own (`.design/standalone-markdown.md`): no project, no tabs, no
 * agent; the file's name, whether it is saved, and the same Markdown surface a doc tab uses. Edits save
 * in place on their own (a browser file once it may be written; a copy on Save where the browser cannot
 * write files). A change made outside is taken in when nothing here is unsaved, and never written over:
 * with unsaved words the person chooses between the file on disk and their own.
 */

type Status = 'loading' | 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';

const POLL_MS = 2000;

export function MarkdownFileApp({ source, readOnly: askedReadOnly = false }: { source: MarkdownSource; readOnly?: boolean }) {
  const { t } = useTranslation();
  const [value, setValue] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [writable, setWritable] = useState(true);
  const [viewing, setViewing] = useState(askedReadOnly);
  const [status, setStatus] = useState<Status>('loading');
  const [failure, setFailure] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ text: string; version: string } | null>(null);
  /** the version the text here was read or last saved at */
  const base = useRef('');
  /** the Markdown as it is now */
  const latest = useRef('');
  const dirty = useRef(false);
  const saving = useRef<Promise<void> | null>(null);
  const timer = useRef(0);

  useEffect(() => {
    document.title = source.name || t('mdfile.title');
  }, [source.name, t]);

  const take = useCallback((text: string, version: string) => {
    base.current = version;
    latest.current = text;
    dirty.current = false;
    setConflict(null);
    setFailure(null);
    setValue(text);
    setRevision((n) => n + 1);
    setStatus('saved');
  }, []);

  useEffect(() => {
    let live = true;
    source.load().then(
      (f) => {
        if (!live) return;
        setWritable(f.writable);
        take(f.text, f.version);
        document.title = source.name;
      },
      (e) => live && (setFailure((e as Error).message), setStatus('error')),
    );
    return () => {
      live = false;
    };
  }, [source, take]);

  const save = useCallback(async (): Promise<void> => {
    if (saving.current) return saving.current.then(() => (dirty.current ? save() : undefined));
    clearTimeout(timer.current);
    timer.current = 0;
    const text = latest.current;
    setStatus('saving');
    saving.current = (async () => {
      try {
        base.current = await source.save(text, base.current);
        setFailure(null);
        if (latest.current === text) {
          dirty.current = false;
          setStatus('saved');
        } else setStatus('dirty');
      } catch (e) {
        if (e instanceof MarkdownConflict) {
          setConflict({ text: e.text, version: e.version });
          setStatus('conflict');
        } else {
          setFailure((e as Error).message);
          setStatus('error');
        }
      } finally {
        saving.current = null;
      }
    })();
    return saving.current;
  }, [source]);

  const onChange = useCallback(
    (md: string) => {
      latest.current = md;
      dirty.current = true;
      setStatus((s) => (s === 'conflict' ? s : 'dirty'));
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        timer.current = 0;
        if (conflict) return;
        void source.autosave().then((ok) => {
          if (ok && dirty.current) void save();
        });
      }, 600);
    },
    [source, save, conflict],
  );

  // a change made outside: taken in when nothing here is unsaved, offered as a choice when something is
  useEffect(() => {
    if (status === 'loading') return;
    let live = true;
    const look = async () => {
      if (saving.current || document.hidden) return;
      const v = await source.peek().catch(() => null);
      if (!live || v === null || v === base.current || saving.current) return;
      const f = await source.load().catch(() => null);
      if (!live || !f || f.version === base.current) return;
      if (!dirty.current) {
        take(f.text, f.version);
        toast(t('mdfile.reloaded', { name: source.name }));
      } else {
        setConflict({ text: f.text, version: f.version });
        setStatus('conflict');
      }
    };
    const id = window.setInterval(look, POLL_MS);
    window.addEventListener('focus', look);
    return () => {
      live = false;
      clearInterval(id);
      window.removeEventListener('focus', look);
    };
  }, [source, status === 'loading', take, t]); // eslint-disable-line react-hooks/exhaustive-deps

  // unsaved words are not left by accident
  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => {
      if (!dirty.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', leave);
    return () => window.removeEventListener('beforeunload', leave);
  }, []);

  const keepMine = () => {
    if (!conflict) return;
    base.current = conflict.version;
    setConflict(null);
    void save();
  };
  const takeTheirs = () => conflict && take(conflict.text, conflict.version);

  const readOnly = !canChange(editability({ viewer: viewing, fileWritable: writable }));
  const statusText = {
    loading: t('mdfile.status.loading'),
    saved: source.kind === 'download' ? t('mdfile.status.opened') : t('mdfile.status.saved'),
    dirty: t('mdfile.status.dirty'),
    saving: t('mdfile.status.saving'),
    error: t('mdfile.status.error'),
    conflict: t('mdfile.status.conflict'),
  }[status];
  return (
    <div className="mdfile" data-status={status}>
      <header className="mdfile-bar">
        <a className="btn ghost sm" href="?" data-mdfile-home="">
          {t('mdfile.home')}
        </a>
        <h1 className="mdfile-name" title={source.name}>
          {source.name}
        </h1>
        <span className="mdfile-status" role="status" aria-live="polite">
          {readOnly ? t('mdfile.status.readOnly') : statusText}
        </span>
        <span className="mdfile-gap" />
        {writable && value !== null && (
          <button className="btn ghost sm" data-mdfile-mode="" onClick={() => setViewing(!viewing)}>
            {viewing ? t('mdfile.edit') : t('mdfile.view')}
          </button>
        )}
        {!readOnly && value !== null && (
          <button className="btn primary sm" data-mdfile-save="" disabled={status === 'saving' || status === 'conflict' || (status === 'saved' && source.kind !== 'download')} onClick={() => void save()}>
            {source.kind === 'download' ? t('mdfile.saveCopy') : t('mdfile.save')}
          </button>
        )}
      </header>
      {!writable && <p className="mdfile-note" data-mdfile-note="readonly">{t('mdfile.notWritable')}</p>}
      {source.kind === 'download' && <p className="mdfile-note" data-mdfile-note="download">{t('mdfile.downloadNote')}</p>}
      {source.kind === 'handle' && <p className="mdfile-note" data-mdfile-note="handle">{t('mdfile.handleNote')}</p>}
      {failure && (
        <p className="mdfile-note error" role="alert" data-mdfile-note="error">
          {status === 'error' && value !== null ? t('mdfile.saveFailed', { reason: failure }) : failure}
        </p>
      )}
      {conflict && (
        <div className="mdfile-note conflict" role="alert" data-mdfile-note="conflict">
          <span>{t('mdfile.conflict')}</span>
          <button className="btn outline sm" data-mdfile-theirs="" onClick={takeTheirs}>
            {t('mdfile.takeTheirs')}
          </button>
          <button className="btn danger sm" data-mdfile-mine="" onClick={keepMine}>
            {t('mdfile.keepMine')}
          </button>
        </div>
      )}
      {value !== null && (
        <MarkdownDocument
          value={value}
          revision={revision}
          onChange={onChange}
          onSave={readOnly ? undefined : () => void save()}
          readOnly={readOnly}
          resolveAsset={source.resolveImage}
          onError={(m) => toast(m, 'error')}
          portal={() => document.body}
        />
      )}
    </div>
  );
}
