import type {
  Actor, AiConfig, AiDraft, ApiClient, BrowseResult, ClaudeCommandCheck, ClaudeDesignNote,
  ClaudeEndpointTest, Conversation, DashQueryRequest, DashQueryResult, DeletedTabGroup, DesignSystemChoice, DocTab, DsUpdate,
  FileState, FolderGroup, FolderInfo, GitState, Health, ImageState, JournalEntry, LinkCheck, LinkMode, LinkSource,
  LinkedPage, PptxAppendPlan, ProjectCard, ProjectKind, Reference, ServerEvent, Stage,
  StagePlan, Transport, TrashedProject, Turn, VersionDetail, VersionList, VersionMeta, VersionRestore,
} from '@dc/core';
import { API_ROUTES, projectRoute, readJson, requestJson, requestWrite, subscribeEvents } from '@dc/core';
import type { ExportReport } from '@dc/export/timing';

/**
 * The contract client over one `Transport` (.design/suite-architecture.md §2.4): every operation
 * the editor performs against a server, grouped by resource and built only from core's `API_ROUTES` /
 * `projectRoute` and request helpers. It opens no connection of its own: the transport does the
 * requests, so the browser's fetch/EventSource wiring and the editor's headers and read-only preview
 * guard stay in `apps/editor/src/api.ts`. `server` is that origin and base path without a trailing
 * slash, used by the methods that hand out a URL a frame or an image loads.
 */

const json = readJson;

export function createApi(transport: Transport, server: string) {
  const call = (path: string, init?: RequestInit): Promise<Response> => transport.call(path, init);
  const post = (path: string, body: unknown) => call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  return {
    resolve: (p: string) => call(API_ROUTES.resolve(p)).then((r) => json<{ name: string }>(r)),
    health: () => requestJson<Health>(transport, API_ROUTES.health()),
    aiConfig: () => call(API_ROUTES.aiConfig()).then((r) => json<AiConfig>(r)),
    saveAiConfig: (d: AiDraft) =>
      call(API_ROUTES.aiConfig(), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(d) }).then((r) => json<{ ok: true }>(r)),
    imageState: (p: string) => call(projectRoute(p).imageGen).then((r) => json<ImageState>(r)),
    setImageState: (p: string, enabled: boolean) =>
      call(projectRoute(p).imageGen, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled }) }).then((r) => json<ImageState>(r)),
    checkClaudeCommand: (command: string) =>
      call(API_ROUTES.claudeCommandCheck(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ command }) }).then((r) => json<ClaudeCommandCheck>(r)),
    testClaudeEndpoint: (d: AiDraft) =>
      call(API_ROUTES.claudeEndpointTest(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(d) }).then((r) => json<ClaudeEndpointTest>(r)),
    resetClaudeEndpoint: () => call(API_ROUTES.claudeEndpoint(), { method: 'DELETE' }).then((r) => json<{ ok: true }>(r)),
    projects: () => call(API_ROUTES.projects()).then((r) => json<ProjectCard[]>(r)),
    /** `where` is a folder name in the projects folder, or `{ path }` for a missing or empty folder anywhere; the project's name comes back */
    createProject: (where: string | { path: string }, title: string, kind: ProjectKind = 'design', size?: [number, number], opts: { git?: boolean; look?: string; template?: string } = {}) =>
      call(API_ROUTES.projects(), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...(typeof where === 'string' ? { name: where } : { path: where.path }), title, kind, ...(size ? { size } : {}), ...(opts.git ? { git: true } : {}), ...(opts.look ? { look: opts.look } : {}), ...(opts.template ? { template: opts.template } : {}) }),
      })
        .then((r) => json<{ ok: true; name?: string; gitError?: string }>(r))
        .then((r) => ({ name: r.name ?? (typeof where === 'string' ? where : ''), gitError: r.gitError })),
    /** what is at a folder anywhere on disk: a project, a free (missing or empty) folder, other files, or a file */
    folder: (path: string) => call(API_ROUTES.folder(path)).then((r) => json<FolderInfo>(r)),
    /** the folders inside a folder; a missing path gives its nearest existing parent, an empty one the home folder */
    browse: (path: string) => call(API_ROUTES.browse(path)).then((r) => json<BrowseResult>(r)),
    /** open a project folder that lives anywhere; the name it is listed under comes back */
    link: (path: string) =>
      call(API_ROUTES.links(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }) }).then((r) => json<{ name: string }>(r)),
    /** open a folder of projects; they are listed together under the folder's name */
    openFolder: (path: string) =>
      call(API_ROUTES.folders(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }) }).then((r) => json<FolderGroup>(r)),
    /** the opened folders and the projects each holds now */
    folders: () => call(API_ROUTES.folders()).then((r) => json<{ folders: FolderGroup[] }>(r)).then((r) => r.folders),
    /** close an opened folder; its projects and files stay where they are */
    closeFolder: (id: string) => call(API_ROUTES.folderGroup(id), { method: 'DELETE' }).then((r) => json<{ ok: true }>(r)),
    /** the projects and folders this project may consult */
    references: (p: string) => call(projectRoute(p).references).then((r) => json<{ references: Reference[] }>(r)).then((r) => r.references),
    setReferences: (p: string, paths: string[]) =>
      call(projectRoute(p).references, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paths }) }).then((r) => json<{ references: Reference[] }>(r)).then((r) => r.references),
    /** take a linked project off the launcher; its folder stays as it is */
    unlink: (p: string) => call(API_ROUTES.unlink(p), { method: 'DELETE' }).then((r) => json<{ ok: true }>(r)),
    /** delete a project: its folder goes to the trash (`id`), from where `restoreTrashed` brings it back */
    duplicateProject: (p: string, name?: string) => post(projectRoute(p).duplicate, { name }).then((r) => json<{ name: string }>(r)),
    trashProject: (p: string) => call(projectRoute(p).base, { method: 'DELETE' }).then((r) => json<{ id: string }>(r)),
    trash: () => call(API_ROUTES.trash()).then((r) => json<TrashedProject[]>(r)),
    restoreTrashed: (id: string) => call(API_ROUTES.trashRestore(id), { method: 'POST' }).then((r) => json<{ name: string }>(r)),
    /** delete forever; without an id, the whole trash */
    purgeTrashed: (id?: string) => call(id ? API_ROUTES.trashItem(id) : API_ROUTES.trash(), { method: 'DELETE' }).then((r) => json<{ ok: true }>(r)),
    /** the whole project as one .zip; `full: false` leaves out the change log and the design systems it installed */
    archive: async (p: string, full: boolean): Promise<Blob> => {
      const res = await call(projectRoute(p).archive(full));
      if (!res.ok) await json(res);
      return res.blob();
    },
    /** the project in Claude's own format, as one .zip, and what to know before publishing it */
    claudeDesign: async (p: string): Promise<{ blob: Blob; notes: ClaudeDesignNote[] }> => {
      const res = await call(projectRoute(p).claudeDesign);
      if (!res.ok) await json(res);
      return { blob: await res.blob(), notes: JSON.parse(decodeURIComponent(res.headers.get('x-dc-notes') ?? '[]')) };
    },
    /** a project from a .zip, a Claude Design package or a Claude Docs .md; the name it was given (and the design systems or notes that came with it) come back */
    importArchive: (file: File, projectName?: string) =>
      call(API_ROUTES.archiveImport(file.name, projectName), { method: 'POST', headers: { 'content-type': 'application/zip' }, body: file })
        .then((r) => json<Awaited<ReturnType<ApiClient['importArchive']>>>(r)),
    /** rename a project's title and/or file it under a launcher group ('' takes it out of its group) */
    patchProject: (p: string, patch: { title?: string; group?: string }) =>
      call(projectRoute(p).base, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) }).then((r) => json<{ ok: true }>(r)),
    files: (p: string) => requestJson<{ files: Record<string, FileState> }>(transport, projectRoute(p).files),
    /** the earlier versions kept of a doc tab (newest first), and the text of one */
    history: (p: string, path: string) => call(projectRoute(p).history(path)).then((r) => json<{ id: string; at: string }[]>(r)),
    keepVersion: (p: string, path: string) => call(projectRoute(p).history(path), { method: 'POST' }).then((r) => json<{ ok: true }>(r)),
    historyItem: (p: string, path: string, id: string) => call(projectRoute(p).historyItem(path, id)).then((r) => json<{ content: string }>(r)),
    /** the tabs a delete took out of a doc, for the tabs panel's “Deleted tabs” menu */
    historyDeleted: (p: string) => call(projectRoute(p).historyDeleted).then((r) => json<DeletedTabGroup[]>(r)),
    markTabDeleted: (p: string, path: string, meta: { index: number; tabs: DocTab[] }) =>
      call(projectRoute(p).historyDeletedTab(path), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(meta),
      }).then((r) => json<{ ok: true }>(r)),
    forgetDeletedTab: (p: string, path: string) => call(projectRoute(p).historyDeletedTab(path), { method: 'DELETE' }).then((r) => json<{ ok: true }>(r)),
    journal: (p: string) => call(projectRoute(p).journal).then((r) => json<JournalEntry[]>(r)),

    /** project-level versions: the timeline, one version's diff against the project now, a manual version, a restore */
    versions: (p: string) => call(projectRoute(p).versions).then((r) => json<VersionList>(r)),
    createVersion: (p: string, note?: string) => post(projectRoute(p).versions, { note }).then((r) => json<{ version: VersionMeta | null }>(r)),
    versionDetail: (p: string, id: string) => call(projectRoute(p).version(id)).then((r) => json<VersionDetail>(r)),
    restoreVersion: (p: string, id: string) => post(projectRoute(p).versionRestore(id), {}).then((r) => json<VersionRestore>(r)),

    /** Resolves with the new version, or with `{ conflict }` carrying the file as it is now. */
    put(
      p: string,
      path: string,
      body: { content: string; baseVersion: string | null; actor: Actor; summary?: string; prompt?: string },
    ): Promise<{ version: string } | { conflict: FileState | null }> {
      return requestWrite<{ version: string }>(transport, projectRoute(p).file(path), {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    },

    remove(p: string, path: string, baseVersion: string): Promise<{ ok: true } | { conflict: FileState | null }> {
      return requestWrite<{ ok: true }>(transport, projectRoute(p).fileRemoval(path, baseVersion), { method: 'DELETE' });
    },

    upload: (p: string, file: File, dir?: string) =>
      call(projectRoute(p).upload(file.name, dir), { method: 'POST', body: file }).then((r) =>
        json<{ path: string; size: number; type: string; created?: boolean }>(r),
      ),

    /** take back an attachment uploaded for a request and never sent (the server keeps anything else) */
    discardUpload: (p: string, path: string) =>
      call(projectRoute(p).uploads(path), { method: 'DELETE' }).then((r) => json<{ removed: boolean }>(r)),

    /** keep a file of an imported folder at its own path under uploads/ (uploads/<folder>-<hash>/…) */
    keepUpload: (p: string, path: string, bytes: Uint8Array) =>
      call(projectRoute(p).uploads(path), { method: 'PUT', body: bytes as Uint8Array<ArrayBuffer> }).then((r) => json<{ path: string; size: number }>(r)),

    assets: (p: string) => call(projectRoute(p).assets).then((r) => json<{ path: string; size: number }[]>(r)),

    /** The project folder's files for the files pane: dot files and node_modules are never listed. */
    entries: (p: string) =>
      call(projectRoute(p).entries).then((r) => json<{ entries: { path: string; size: number; mtime: number }[] }>(r)),

    /** URL of one file of the folder, read-only (the files pane's preview, thumbnails and "open in new window"). */
    entryUrl: (p: string, path: string) => `${server}/${projectRoute(p).entry(path)}`,

    /** One file of the folder, read-only, as bytes. */
    entryBytes: (p: string, path: string) => call(projectRoute(p).entry(path), { redirect: 'error' }).then((r) => r.ok ? r.arrayBuffer() : json<never>(r)),

    removeAsset: (p: string, path: string) =>
      call(projectRoute(p).removeAsset(path), { method: 'DELETE' }).then((r) => json<{ ok: true }>(r)),

    installDs: (p: string, source: DesignSystemChoice) =>
      call(projectRoute(p).designSystems, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(typeof source === 'string' ? { from: source } : source),
      }).then((r) => json<{ record: unknown; fonts: string[] }>(r)),

    /** Where each installed design system stands against its source (`.design/design-system-unified.md`). */
    dsCheck: (p: string) =>
      call(projectRoute(p).designSystemsCheck, { method: 'POST' }).then((r) => json<{ systems: DsUpdate[] }>(r)),

    /** An installed system's current source tokens, for an explicit Sync; nothing is written until the editor does. */
    dsSource: (p: string, namespace: string) =>
      call(projectRoute(p).designSystemSource(namespace)).then((r) =>
        json<{ tokens: string; version: string; title: string; artifact: string; source: DesignSystemChoice; state: DsUpdate['state'] }>(r),
      ),

    /** The projects whose pages this one can take, each with its pages (.design/cross-kind-embedding.md). */
    linkSources: (p: string) => call(projectRoute(p).linkSources).then((r) => json<{ sources: LinkSource[] }>(r)),

    /** Put a page of another project in this one, live (an artboard, a frozen dashboard; its picture is drawn after) or as a picture; the caller puts it on the page. */
    linkPage: (p: string, from: string, page: string, mode?: LinkMode) =>
      post(projectRoute(p).linkPage, { from, page, ...(mode ? { mode } : {}) }).then((r) => json<{ record: LinkedPage; size: [number, number] | null; title: string }>(r)),

    /** The picture kept beside a live copy (drawn first when it is not there yet), and its pixel size. */
    linkPoster: (p: string, path: string) => post(projectRoute(p).linkPoster, { path }).then((r) => json<{ poster: string; size: [number, number] | null }>(r)),

    /** Where each linked page stands against its original. */
    linkCheck: (p: string) => post(projectRoute(p).linkCheck, {}).then((r) => json<{ links: LinkCheck[] }>(r)),

    /** Copy the original of a linked page again. */
    linkRefresh: (p: string, path: string) => post(projectRoute(p).linkRefresh, { path }).then((r) => json<{ record: LinkedPage; changed: boolean; size: [number, number] | null }>(r)),

    /** Take back the last update (or unlink) of a linked page. */
    linkUndo: (p: string, path: string) => post(projectRoute(p).linkUndo, { path }).then((r) => json<{ record: LinkedPage }>(r)),

    /** Let go of the original: the record goes, the copy stays. */
    linkUnlink: (p: string, path: string) => post(projectRoute(p).linkUnlink, { path }).then((r) => json<{ record: LinkedPage }>(r)),

    /** Convert a PowerPoint into slides for the open deck: a pure conversion (nothing is written);
     * the slides' media rides along as base64 and the editor performs the append transaction. */
    pptxSlides: (p: string, bytes: Uint8Array, name: string) =>
      call(projectRoute(p).pptxSlides(name), {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: bytes as Uint8Array<ArrayBuffer>,
      }).then((r) => json<PptxAppendPlan>(r)),

    effects: (p: string, q?: string, scope?: 'project' | 'mine' | 'all') =>
      call(projectRoute(p).effects(q, scope === 'all' ? undefined : scope)).then((r) => json<Awaited<ReturnType<ApiClient['effects']>>>(r)),
    effectSave: (p: string, name: string) => post(projectRoute(p).effectsSave, { name }).then((r) => json<{ ok: true; name: string; version?: number }>(r)),
    effectUse: (p: string, name: string) => post(projectRoute(p).effectsUse, { name }).then((r) => json<{ ok: true; name: string; version?: number }>(r)),

    /** Turn the open deck into a new motion project (the deck is only read); the new name, counts and Markdown report come back. */
    convertMotion: (p: string, name?: string) =>
      post(projectRoute(p).convertMotion, name ? { name } : {}).then((r) => json<{ name: string; scenes: number; skipped: number; report: string }>(r)),
    /** One page sent to a new project of another kind (slide / scene / artboard). */
    convertPage: (p: string, body: { page: string; to: 'slides' | 'motion' | 'design'; name?: string }) =>
      post(projectRoute(p).convertPage, body).then((r) => json<{ name: string; kind: 'slides' | 'motion' | 'design'; id: string; title: string; losses: number; report: string }>(r)),
    /** Copy media from another project by path (a pasted page's pictures and fonts); an existing file is kept. */
    copyAssets: (p: string, from: string, paths: string[]) =>
      post(projectRoute(p).copyAssets, { from, paths }).then((r) => json<{ copied: string[]; missing: string[] }>(r)),

    uninstallDs: (p: string, namespace: string) =>
      call(projectRoute(p).designSystem(namespace), { method: 'DELETE' }).then((r) => json<{ ok: true }>(r)),

    /** Where a project's assets are served (for slide frames). */
    /** Can this machine render a motion piece exactly (Chrome or Edge, and ffmpeg)? */
    renderCapabilities: () => call(API_ROUTES.renderCapabilities()).then((r) => json<{ chrome: boolean; ffmpeg: boolean }>(r)),
    /** A page as a PDF, printed by the server's Chrome; rejects with status 501 when the machine has none. */
    renderPdf: async (html: string, paper: 'page' | 'a4', signal?: AbortSignal): Promise<Blob> => {
      const res = await call(API_ROUTES.pdf(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ html, paper }), signal });
      if (!res.ok) return json<never>(res);
      return res.blob();
    },
    /**
     * Render a motion piece on the server. Progress arrives as lines; resolves to the video's file name
     * (fetch it with `renderedUrl`) and where the time went. Aborting the signal stops the render.
     */
    renderMotion: async (p: string, format: string, opts: { container?: 'mp4' | 'gif'; width?: number; height?: number; fps?: number; quality?: string; from?: number; to?: number; cover?: boolean; coverFirst?: boolean }, onProgress: (done: number, total: number) => void, signal: AbortSignal): Promise<{ file: string; report: ExportReport }> => {
      const res = await call(projectRoute(p).render, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ format, ...opts }), signal });
      if (!res.ok || !res.body) return json<never>(res);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (value) buf += value;
        let i: number;
        while ((i = buf.indexOf('\n')) >= 0) {
          const msg = JSON.parse(buf.slice(0, i)) as { progress?: [number, number]; done?: string; report?: ExportReport; error?: string; code?: string };
          buf = buf.slice(i + 1);
          if (msg.progress) onProgress(msg.progress[0], msg.progress[1]);
          else if (msg.done) return { file: msg.done, report: msg.report! };
          else if (msg.code) throw Object.assign(new Error(msg.error ?? ''), { code: msg.code });
        }
        if (done) throw new Error('the render ended without a file');
      }
    },
    /** An export made in the browser tells the server how it went, so the log has both routes. */
    logExport: (p: string, report: ExportReport, why?: string) =>
      void call(projectRoute(p).exportReport, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ report, why }) }).catch(() => {}),
    renderedUrl: (p: string, file: string) => `${server}/${projectRoute(p).rendered(file)}`,
    /** A server-rendered file's bytes through the transport, so the request carries the client's token. */
    renderedBlob: async (p: string, file: string, signal?: AbortSignal): Promise<Blob> => {
      const res = await call(projectRoute(p).rendered(file), { signal });
      if (!res.ok) await json(res);
      return res.blob();
    },
    /** The open page's report for Claude Code (`.runs.json`): a dashboard's, or a deck's self-check. */
    writeRuns: (p: string, report: unknown) => call(projectRoute(p).runs, { method: 'PUT', body: JSON.stringify(report, null, 1) }).then((r) => json<{ ok: true }>(r)),
    /** One dashboard dataset call: the connector's answer, or why it failed, as the server sent it. */
    query: async (p: string, body: DashQueryRequest): Promise<DashQueryResult> => {
      const res = await call(projectRoute(p).query, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      // A refusal the server states in JSON (an unknown connector, a bad dashboard) is an answer here, not a thrown error.
      const answer = (await res.json().catch(() => ({ ok: false, state: 'failed', message: res.statusText }))) as {
        ok?: boolean;
        answer?: unknown;
        state?: string;
        message?: string;
        ms?: number;
        error?: string;
      };
      if (!res.ok && answer.ok === undefined) return { ok: false, state: 'failed', message: answer.error ?? res.statusText };
      if (answer.ok) return { ok: true, answer: answer.answer, ms: answer.ms ?? 0 };
      return { ok: false, state: answer.state ?? 'failed', message: answer.message ?? '', ...(answer.ms !== undefined ? { ms: answer.ms } : {}) };
    },
    /** A picture of one slide as the open deck drew it, kept in `renders/look/` for Claude Code to look at. */
    putSlidePicture: (p: string, id: string, png: Blob) => call(projectRoute(p).look(id), { method: 'PUT', body: png }).then((r) => json<{ ok: true; path: string }>(r)),
    rawBase: (p: string) => `${server}/${projectRoute(p).rawBase}`,
    /** One project file under `rawBase` (each path segment encoded). */
    rawUrl: (p: string, path: string) => `${server}/${projectRoute(p).raw(path)}`,
    /** rawBase for the frames that draw a project's pictures: `rev` changes when an outside edit replaces one, so the frame asks for it again */
    frameBase: (p: string, rev: number) => `${server}/${projectRoute(p).frameBase(rev)}`,

    delegate: (p: string, body: unknown) =>
      call(projectRoute(p).delegate, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => json<{ id: string }>(r)),

    /** the project's stored conversation record, oldest first (.design/chat-panel.md) */
    transcript: (p: string) => call(projectRoute(p).transcript).then((r) => json<Turn[]>(r)),

    conversation: (p: string) => call(projectRoute(p).conversation).then((r) => json<Conversation | null>(r)),

    /** forget the project's Claude Code conversation: the next request starts fresh, its turns stay in the record */
    forgetConversation: (p: string) => call(projectRoute(p).conversation, { method: 'DELETE' }).then((r) => json<{ ok: boolean }>(r)),

    stopDelegate: (p: string, id: string) => call(projectRoute(p).delegateStop(id), { method: 'DELETE' }).then((r) => json<{ ok: boolean }>(r)),

    /** a message sent into a running turn: 'sent' into the process, or 'queued' for the next turn */
    delegateMessage: (p: string, id: string, text: string) =>
      call(projectRoute(p).delegateMessage(id), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
      }).then((r) => json<{ ok: true; state: 'sent' | 'queued' }>(r)),

    respondDelegate: (p: string, id: string, requestId: string, decision: { allow: boolean; scope?: 'once' | 'run'; message?: string; answer?: string }) =>
      call(projectRoute(p).delegateRespond(id), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestId, ...decision }),
      }).then((r) => json<{ ok: true }>(r)),

    /** `init`: the project is in no repository, and the person agreed to give it one of its own */
    commit: (p: string, message: string, init = false) =>
      call(projectRoute(p).commit, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message, init }),
      }).then((r) => r.json() as Promise<{ ok: boolean; output: string }>),
    /** where a commit of this project would land */
    git: (p: string) => call(projectRoute(p).git).then((r) => json<GitState>(r)),

    /** the project's commits, newest first; empty when there is no repository (or no commit) yet */
    stages: (p: string) => call(projectRoute(p).stages).then((r) => json<{ repo: boolean; stages: Stage[] }>(r)),
    /** jump back: `dry` only reports the files the jump would change */
    restoreStage: (p: string, stage: string, dry = false) =>
      call(projectRoute(p).restoreStage, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ stage, dry }),
      }).then((r) => json<StagePlan>(r)),

    events(p: string, on: (e: ServerEvent) => void, onStatus: (s: 'open' | 'closed') => void): () => void {
      return subscribeEvents(transport, projectRoute(p).events, on, onStatus);
    },
  } satisfies ApiClient;
}
