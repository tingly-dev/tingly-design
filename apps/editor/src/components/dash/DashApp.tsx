import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DASH_INDEX, DASH_PAGE, dashLang, parseDash, sandboxDoc, type FromDash, type QuerySource } from '@dc/core';
import { display, openPane, toast, useStore } from '../../store';
import { isSaving } from '../../editEngine';
import {
  changedParams,
  datasetsChanged,
  load,
  pageFiles,
  postFrame,
  refreshAll,
  reloadPage,
  resetDash,
  runQuery,
  scheduleRuns,
  sourceUnavailable,
  setFrame,
  setMode,
  setParams,
  setTheme,
  editDash,
  useDash,
  useDashIndex,
  useDatasets,
  want,
  dashImport,
} from './dash';
import { FileMenu, imageExportItems } from '../FileMenu';
import { KindTopBar, BarButton } from '../TopBar';
import { FilePdf, Refresh, Target } from '../icons';
import { fileStem } from '../../imageExport';
import { pdfHint, printWindow, savePdf, useDirectPdf } from '../../pdfExport';
import { AskClaude } from '../AskClaude';
import { SourcesPanel } from './Sources';
import { FilesPanel } from './FilesPanel';
import { KindJournal } from '../KindOverlays';
import { ChatColumn } from '../ChatPane';
import { replaceUrl } from '../../host';
import { SERVER } from '../../base';
import { currentLanguage, htmlLang, t as tr } from '../../i18n';

/** How much of the page's foot the floating request bar covers (none when it sits in the conversation column). */
function footNow(): number {
  const main = document.querySelector('.dashmain');
  const bar = main?.querySelector(':scope > .dsask:not(.chat-composer)');
  if (!main || !bar) return 0;
  return Math.max(0, main.getBoundingClientRect().bottom - bar.getBoundingClientRect().top);
}

/** Keeps the page told how much the request bar covers, as the bar grows, shrinks or moves away. */
function useFoot(): void {
  useEffect(() => {
    let last = -1;
    const tell = () => {
      const px = Math.round(footNow());
      if (px !== last) postFrame({ dc: 'dash-foot', px: (last = px) });
    };
    const ro = new ResizeObserver(tell);
    const mo = new MutationObserver(() => {
      ro.disconnect();
      const main = document.querySelector('.dashmain');
      if (main) ro.observe(main);
      const bar = main?.querySelector(':scope > .dsask');
      if (bar) ro.observe(bar);
      tell();
    });
    const main = document.querySelector('.dashmain');
    if (main) mo.observe(main, { childList: true, subtree: false, attributes: true, attributeFilter: ['class'] });
    mo.takeRecords();
    if (main) ro.observe(main);
    const bar = main?.querySelector(':scope > .dsask');
    if (bar) ro.observe(bar);
    tell();
    return () => (ro.disconnect(), mo.disconnect());
  }, []);
}

const imageWaits = new Map<string, { ok: (b: Blob) => void; fail: (e: Error) => void }>();

/** The page as drawn now, as a PNG, made inside its frame. */
function pageImage(scale = 2): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const id = Math.random().toString(36).slice(2);
    const timer = setTimeout(() => (imageWaits.delete(id), reject(new Error('timeout'))), 20000);
    imageWaits.set(id, { ok: (b) => (clearTimeout(timer), resolve(b)), fail: (e) => (clearTimeout(timer), reject(e)) });
    postFrame({ dc: 'dash-export', id, scale });
  });
}

const printWaits = new Map<string, { ok: (html: string) => void; fail: (e: Error) => void }>();

/** The page as drawn now, as a standalone document laid out for printing, made inside its frame. */
function pagePrintHtml(): Promise<string> {
  return new Promise((resolve, reject) => {
    const id = Math.random().toString(36).slice(2);
    // the frame waits up to ten seconds for data still loading before it answers
    const timer = setTimeout(() => (printWaits.delete(id), reject(new Error(tr('dash.export.timeout')))), 30000);
    printWaits.set(id, { ok: (h) => (clearTimeout(timer), resolve(h)), fail: (e) => (clearTimeout(timer), reject(e)) });
    postFrame({ dc: 'dash-print', id });
  });
}

/** What the server's Chrome may load while it prints: what the frame itself could (pictures and fonts inline, nothing from the network). */
const PRINT_CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">`;

/** The dashboard as one PDF: the page as drawn now, in the theme showing, cut into pages as wide as it is. A machine with no Chrome gets the print window. */
async function exportDashPdf(name: string): Promise<void> {
  try {
    await savePdf(`${name}.pdf`, {
      html: async () => (await pagePrintHtml()).replace(/<head[^>]*>/i, (m) => m + PRINT_CSP),
      paper: 'page',
      fonts: false,
      print: async () => void printWindow(await pagePrintHtml(), true),
    });
  } catch (e) {
    toast((e as Error).message, 'error');
  }
}

/**
 * The page, in its own sandboxed frame. Two frames take turns: the one on
 * stage stays while the next page boots in a hidden twin (a fresh frame each
 * time, so the page's scripts start clean), and the swap waits until the twin
 * has mounted its page. A change Claude Code lands in several writes then
 * appears in steps, and the page never goes blank while it happens.
 */
function PageFrame() {
  const { t } = useTranslation();
  const pageKey = useDash((s) => s.pageKey);
  // counts boots per slot: a slot's frame mounts fresh for each boot, and the slots alternate
  const [gen, setGen] = useState<[number, number]>([0, 0]);
  const [active, setActive] = useState(0);
  // which slots hold a frame: the page that left the stage is taken down, so its scripts stop
  const [mounted, setMounted] = useState<[boolean, boolean]>([true, false]);
  // what the message router goes by: the slot on stage, and the slot a page is booting in (the first page boots where it stands)
  const stage = useRef<{ active: 0 | 1; pending: 0 | 1 | null; swap: number }>({ active: 0, pending: 0, swap: 0 });
  const frames = [useRef<HTMLIFrameElement>(null), useRef<HTMLIFrameElement>(null)];
  // the frame's own words (its error banner) follow <html lang>; a language change reloads the page
  const lang = htmlLang(currentLanguage());
  const srcdoc = useMemo(() => sandboxDoc(SERVER, 'dash', lang), [lang]);
  const datasets = useDatasets();
  const ids = useRef<string[]>([]);
  ids.current = datasets.map((d) => d.id);

  // the page that booted takes the stage; what the old page reported is not what is drawn now
  const adopt = (slot: 0 | 1) => {
    const st = stage.current;
    if (st.pending !== slot) return;
    st.pending = null;
    clearTimeout(st.swap);
    st.active = slot;
    setFrame(frames[slot].current?.contentWindow ?? null);
    useDash.setState({ report: null, derived: {} });
    setActive(slot);
    setMounted(slot === 0 ? [true, false] : [false, true]);
  };

  const boot = (slot: 0 | 1) => {
    const st = stage.current;
    st.pending = slot;
    clearTimeout(st.swap);
    // a page that never finishes mounting (a script stopped early) still takes the stage after a wait
    st.swap = window.setTimeout(() => adopt(slot), 5000);
    setGen((g) => (slot === 0 ? [g[0] + 1, g[1]] : [g[0], g[1] + 1]));
    setMounted((m) => (slot === 0 ? [true, m[1]] : [m[0], true]));
  };

  // its files changed: the next page boots in the other slot; a boot still under way starts over with the newer files
  const lastKey = useRef(pageKey);
  useEffect(() => {
    if (lastKey.current === pageKey) return;
    lastKey.current = pageKey;
    const st = stage.current;
    boot(st.pending ?? (st.active === 0 ? 1 : 0));
  }, [pageKey]);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      const w = e.source as Window | null;
      const slot = w === frames[0].current?.contentWindow ? 0 : w === frames[1].current?.contentWindow ? 1 : -1;
      if (slot < 0 || !w) return;
      const st = stage.current;
      const m = e.data as FromDash;
      if (!m || typeof m !== 'object' || typeof m.dc !== 'string') return;
      const d = useDash.getState();
      if (m.dc === 'ready') {
        if (slot !== st.pending && slot !== st.active) return;
        // the page still booting becomes the one we talk to (it is on its way to the stage):
        // it asks for its data while mounting, before it declares, and the answers come back to it here
        if (slot === st.pending) setFrame(w);
        // a frame on stage that loaded again by itself (a language change) is handed its page again; what the old one reported is gone
        else if (st.pending === null) useDash.setState({ report: null, derived: {} });
        const pane = useStore.getState().pane;
        w.postMessage({ dc: 'dash-page', files: pageFiles(), datasets: ids.current, params: d.params, theme: d.theme, link: decodeURIComponent(location.hash.slice(1)), mode: d.mode, lang: dashLang(parseDash(display(useStore.getState(), DASH_INDEX))), hold: pane === 'sources' || pane === 'files', foot: footNow() }, '*');
        return;
      }
      if (m.dc === 'dash-declared') {
        // the page has mounted: now it takes the stage (one on stage that loaded again has nothing to hand over)
        if (slot === st.pending) adopt(slot);
        else if (slot !== st.active) return;
        useDash.setState({ loaders: m.loaders });
        // a dataset loaded as plain rows before its page declared a loader: load it again
        const now = useDash.getState();
        for (const id of m.loaders) if (now.states[id] && !now.raw[id]) void load(id, true);
        return;
      }
      // the page still booting asks for its data while it mounts: hear it too (the replies go to it — the frame we talk to is already the booting one)
      if (m.dc === 'dash-want') {
        if (slot === st.active || slot === st.pending) want(m.ids);
        return;
      }
      // everything else a page says counts only from the one on stage; the one still booting is not listened to
      if (slot !== st.active) return;
      switch (m.dc) {
        case 'dash-set-params':
          setParams(m.params);
          break;
        case 'dash-refresh':
          if (m.id) void load(m.id, true);
          else refreshAll();
          break;
        case 'dash-link': {
          const url = new URL(location.href);
          url.hash = m.name ? encodeURIComponent(m.name) : '';
          replaceUrl(url);
          break;
        }
        case 'dash-report':
          useDash.setState({ report: m.report, derived: m.derived });
          scheduleRuns();
          break;
        case 'dash-call': {
          const src = datasets.find((x) => x.id === m.id)?.dataset?.source as QuerySource | undefined;
          if (!src || src.kind !== 'query') return postFrame({ dc: 'dash-call-result', call: m.call, error: `${m.id} is not a query` });
          void runQuery({ ...src, tool: m.tool, args: m.args }, d.params).then((r) =>
            postFrame(r.ok ? { dc: 'dash-call-result', call: m.call, answer: r.answer } : { dc: 'dash-call-result', call: m.call, error: r.message }),
          );
          break;
        }
        case 'dash-pick':
          useDash.setState({ pick: m.pick, open: m.pick.sources[0] ?? null });
          openPane('sources');
          break;
        case 'dash-exported': {
          const x = imageWaits.get(m.id);
          imageWaits.delete(m.id);
          if (m.blob) x?.ok(m.blob);
          else x?.fail(new Error(m.error ?? 'failed'));
          break;
        }
        case 'dash-printed': {
          const w = printWaits.get(m.id);
          printWaits.delete(m.id);
          if (m.html) w?.ok(m.html);
          else w?.fail(new Error(m.error ?? tr('dash.export.failed')));
          break;
        }
        case 'key':
          if (m.key === 'Escape' && d.mode === 'data') setMode('page');
          break;
      }
    };
    addEventListener('message', onMsg);
    return () => removeEventListener('message', onMsg);
  }, [datasets]);

  useEffect(
    () => () => {
      clearTimeout(stage.current.swap);
      setFrame(null);
    },
    [],
  );

  return (
    <>
      {/* the keys name the slot too: both slots can be on the same boot number */}
      {mounted[0] && <iframe ref={frames[0]} key={`a${gen[0]}`} className={active === 0 ? 'dashframe' : 'dashframe-next'} title={t('dash.frameTitle')} sandbox="allow-scripts" srcDoc={srcdoc} />}
      {mounted[1] && <iframe ref={frames[1]} key={`b${gen[1]}`} className={active === 1 ? 'dashframe' : 'dashframe-next'} title={t('dash.frameTitle')} sandbox="allow-scripts" srcDoc={srcdoc} />}
    </>
  );
}

/** Reload the page when its files change; reload datasets whose source changed. */
function Watch() {
  const pageKey = useStore(
    (s) =>
      Object.keys(s.files)
        .filter((p) => p.startsWith('files/'))
        .sort()
        .map((p) => p + '\n' + (display(s, p) ?? ''))
        .join('\0') +
      // the page is told its language when it loads
      '\0lang=' +
      (dashLang(parseDash(display(s, DASH_INDEX))) ?? ''),
  );
  const datasets = useDatasets();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(reloadPage, 250);
    return () => clearTimeout(t);
  }, [pageKey]);
  const ids = datasets.map((d) => d.id).join(',');
  const lastIds = useRef(ids);
  useEffect(() => {
    datasetsChanged(datasets);
    // the page is told which ids are datasets when it loads: a new or removed one needs a reload
    if (lastIds.current !== ids) {
      lastIds.current = ids;
      reloadPage();
    }
  }, [datasets, ids]);
  return null;
}

function Filters() {
  const { t } = useTranslation();
  const params = useDash((s) => s.params);
  const index = useDashIndex();
  const set = changedParams(params, index.params);
  if (!set.length) return null;
  const show = (v: unknown) => (Array.isArray(v) ? v.join(t('dash.listSep')) : v === null || v === undefined ? t('dash.filters.empty') : String(v));
  return (
    <div className="dashfilters" aria-label={t('dash.filters.label')}>
      {set.map((k) => (
        <span key={k} className="chip" title={`${k} = ${JSON.stringify(params[k] ?? null)}`}>
          {t('dash.filters.chip', { name: k, value: show(params[k]) })}
        </span>
      ))}
      <button className="btn ghost" onClick={() => setParams(null)}>
        {t('dash.filters.reset')}
      </button>
    </div>
  );
}

export function DashApp() {
  const { t } = useTranslation();
  const index = useDashIndex();
  const project = useStore((s) => s.project);
  const connected = useStore((s) => s.connected);
  const saving = useStore(isSaving);
  const journalOpen = useStore((s) => s.journalOpen);
  const mode = useDash((s) => s.mode);
  const theme = useDash((s) => s.theme);
  const side = useStore((s) => s.pane);
  const direct = useDirectPdf();
  const refreshable = useDatasets().some(({ dataset }) => dataset && !sourceUnavailable(dataset.source));

  useEffect(() => {
    resetDash();
  }, [project]);
  useFoot();
  // a page that plays (a visual short) holds still while its sources or files are open beside it
  const looking = side === 'sources' || side === 'files';
  useEffect(() => {
    postFrame({ dc: 'dash-hold', on: looking });
  }, [looking]);
  useEffect(() => {
    document.title = t('dash.bar.docTitle', { title: index.title });
  }, [index.title, t]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      if (e.key === 'Escape' && useDash.getState().mode === 'data') setMode('page');
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className={`app dash${side === 'sources' || side === 'files' || side === 'chat' ? ' with-side' : ''}`} data-mode={mode}>
      <KindTopBar
        title={{ value: index.title, label: t('dash.title.nameLabel'), hint: t('dash.title.renameHint'), onRename: (v) => editDash((d) => (d.title = v), 'dashboard renamed') }}
        theme={{ hint: t('dash.bar.themeHint'), preview: { options: [{ id: 'light', label: t('dash.bar.light') }, { id: 'dark', label: t('dash.bar.dark') }], value: theme, onChange: (v) => setTheme(v as 'light' | 'dark') } }}
        file={
          <FileMenu
            claudeDesign
            target={dashImport}
            label={t('dash.kind')}
            items={[
              { id: 'pdf', label: t('common.transfer.label.pdf'), hint: pdfHint(t('common.transfer.hint.dashPdf'), direct), icon: <FilePdf />, run: () => exportDashPdf(fileStem(index.title, 'dashboard')) },
              ...imageExportItems({ hint: t('common.transfer.hint.dashPage'), name: `${fileStem(index.title, 'dashboard')}.png`, make: () => pageImage(), rule: true }),
            ]}
          />
        }
      >
        <Filters />
        {refreshable && <BarButton icon={<Refresh />} label={t('dash.bar.refresh')} title={t('dash.bar.refreshAllTitle')} onClick={refreshAll} />}
        <BarButton icon={<Target />} label={t('dash.bar.dataMode')} title={t('dash.bar.dataModeTitle')} on={mode === 'data'} onClick={() => setMode(mode === 'data' ? 'page' : 'data')} />
      </KindTopBar>
      <main className="dashmain">
        {mode === 'data' && <div className="dashhint">{t('dash.bar.dataModeHint')}</div>}
        <PageFrame />
        <AskClaude
          file={DASH_PAGE}
          placeholder={t('dash.ask.placeholder')}
          context={() => {
            const { pick, open } = useDash.getState();
            const lines: string[] = [];
            if (pick) {
              const detail =
                (pick.field ? t('dash.ask.field', { field: pick.field }) : '') +
                (pick.where ? t('dash.ask.where', { where: pick.where }) : pick.row !== undefined ? t('dash.ask.row', { row: pick.row }) : '') +
                (pick.at ? t('dash.ask.at', { at: pick.at }) : '');
              lines.push(t('dash.ask.picked', { sources: pick.sources.join(' '), detail }));
            } else if (open) lines.push(t('dash.ask.open', { id: open }));
            return lines.join('\n');
          }}
        />
      </main>
      {side === 'sources' && <SourcesPanel />}
      {side === 'files' && <FilesPanel />}
      {side === 'chat' && <ChatColumn kind="dashboard" />}
      <Watch />
      <KindJournal />
    </div>
  );
}
