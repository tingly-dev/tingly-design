import { unzipSync, zipSync } from 'fflate';
import { backendSupports, type ApiClient, type BackendCapabilities } from '@dc/core';

/**
 * The keys a result's `notes` can carry; the host says each in its own words (`params` names the values):
 * the ZIP's own (`archive*Skipped`: what was left out of an import) and the Claude Design exchange's.
 */
export const ARCHIVE_NOTE_KEYS = [
  'archiveJournalSkipped', 'archiveSystemsSkipped', 'archiveFilesSkipped',
  'missingPictures', 'missingData', 'connector', 'localSystem', 'slidePictures', 'sqlite', 'queryData', 'localLinks', 'dsAliases',
] as const;

type Imported = Awaited<ReturnType<ApiClient['importArchive']>>;
type Exported = Awaited<ReturnType<ApiClient['claudeDesign']>>;

export interface ArchiveImportResult extends Omit<Imported, 'pptx'> {
  /** which door the file came in by: a project ZIP, a Claude Design package or a PowerPoint deck */
  source: 'zip' | 'claude-design' | 'pptx';
  /** the PowerPoint report and its diagnostics, as data; the host draws its own dialog */
  pptx?: Imported['pptx'];
}

/** What a refusal that never reached the server was about; the host says each in its own words. */
export const ARCHIVE_ERROR_KEYS = [
  /** this helper does not offer that transfer (its gate is off) */
  'unavailable',
  /** a PowerPoint file the converter would not take: `diagnostics` says why, per object */
  'pptxRefused',
  /** a Claude Design package, which this server does not import (it reads project ZIPs only); nothing was uploaded */
  'claudeDesignUnsupported',
] as const;
export type ArchiveErrorKey = (typeof ARCHIVE_ERROR_KEYS)[number];

/**
 * A failed transfer: the HTTP status when the server answered, a PowerPoint's diagnostics when it was refused
 * (by the browser converter or by the server), and a `key` when the refusal is this helper's own.
 */
export class ArchiveError extends Error {
  constructor(message: string, readonly status: number | undefined, readonly diagnostics: NonNullable<Imported['pptx']>['diagnostics'] | undefined, options?: { cause?: unknown; key?: ArchiveErrorKey }) {
    super(message, options);
    this.name = 'ArchiveError';
    this.key = options?.key;
  }
  readonly key: ArchiveErrorKey | undefined;
}

/** A file name from a person's title: folder separators and reserved characters become `-`. */
function savedName(o: { title?: string; filename?: string }, folder: string, suffix: string): string {
  if (o.filename?.trim()) return /\.zip$/i.test(o.filename) ? o.filename : `${o.filename}.zip`;
  const title = o.title?.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80);
  return `${title || folder}${suffix}`;
}

export interface ArchiveHelperOptions {
  /** the host's `health.backendCapabilities`; each gate needs its flag spelled out, a missing map opens none */
  capabilities: BackendCapabilities | undefined;
  /** the folder name for an imported project (a UUID, say); never derived from a title */
  newName?: () => string;
  /**
   * Where a `.pptx` is converted. `browser` (the default) turns it into a project in the page and imports that as a
   * project ZIP, so any server that imports project ZIPs takes PowerPoint decks (the Go server does not read them);
   * `server` sends the file as it is, for a server that converts it itself.
   */
  pptx?: 'browser' | 'server';
}

/** What a project can be saved as and loaded from, gated one flag at a time. No UI: the host saves the Blob and says the notes. */
export function createArchiveHelper(client: Pick<ApiClient, 'archive' | 'claudeDesign' | 'importArchive'>, { capabilities: caps, newName, pptx: pptxIn = 'browser' }: ArchiveHelperOptions) {
  const on = (key: keyof BackendCapabilities) => caps !== undefined && backendSupports(caps, key);
  const can = {
    /** the project's files as a ZIP */
    exportZip: caps?.archive === true,
    /** the ZIP with its local state too (change log, installed design systems) */
    exportFull: caps?.archive === true && caps.archiveFull === true,
    /**
     * a Claude Design package: its own read (`claudeDesign`), apart from render `export`, as the editor's menu gates it;
     * a map that leaves the flag out (written before it existed) keeps the old rule, `archive` and `export`
     */
    exportClaudeDesign: caps?.claudeDesign === undefined ? caps?.archive === true && caps.export === true : caps.claudeDesign === true,
    /** a ZIP or PowerPoint deck becomes a new project */
    import: on('importArchive') && caps?.write === true && caps.createProject === true,
    /** a Claude Design package becomes one too: the server must say so (`importClaudeDesign`); a server that advertises nothing is taken to */
    importClaudeDesign: on('importArchive') && caps?.write === true && caps.createProject === true && on('importClaudeDesign'),
  };
  const accept = '.zip,.pptx,application/zip,application/vnd.openxmlformats-officedocument.presentationml.presentation';
  const fail = (e: unknown): never => {
    const err = e as Error & { status?: number; body?: { diagnostics?: NonNullable<Imported['pptx']>['diagnostics'] } };
    throw new ArchiveError(err.message, typeof err.status === 'number' ? err.status : undefined, err.body?.diagnostics, { cause: e });
  };
  /** A project ZIP of ours carries its manifest; otherwise the package's own index decides, as the Node server reads it. */
  async function isClaudeDesignPackage(file: File): Promise<boolean> {
    if (!/\.zip$/i.test(file.name) && !file.type.includes('zip')) return false;
    try {
      const names: string[] = [];
      unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: (f) => (names.push(f.name), false) });
      if (names.includes('tingly-design.json')) return false;
      const { detectClaudeDesign } = await import('@dc/core/claudeDesign');
      return detectClaudeDesign(names) !== null;
    } catch {
      // not readable here: the server says what it makes of it
      return false;
    }
  }
  /** The deck is read here, the project's files go up as one ZIP: the server only has to import projects. */
  async function importPowerPoint(file: File): Promise<ArchiveImportResult> {
    const { importPptx } = await import('@dc/core/pptx');
    const id = 'pptx-' + Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('');
    const stem = file.name.replace(/\.[^.]+$/, '') || 'presentation';
    const result = importPptx(new Uint8Array(await file.arrayBuffer()), { id, title: stem });
    if (!result.ok) throw new ArchiveError('the PowerPoint file was not imported', undefined, result.diagnostics, { key: 'pptxRefused' });
    try {
      const zip = new File([zipSync(result.files) as BlobPart], `${stem}.zip`, { type: 'application/zip' });
      const r = await client.importArchive(zip, newName?.());
      return { ...r, source: 'pptx', pptx: { report: result.report.path, source: result.report.source, diagnostics: result.diagnostics, slides: result.report.slides } };
    } catch (e) {
      return fail(e);
    }
  }
  return {
    can,
    /** the `accept` of a file input, and the extensions it lists */
    accept,
    extensions: ['.zip', '.pptx'] as const,
    /** The saved file is `filename` when given, else named after `title`, else after the folder (`<name>.zip`, `<name>-files.zip` without the local state). */
    async exportZip(name: string, options: { full?: boolean; title?: string; filename?: string } = {}): Promise<{ blob: Blob; filename: string }> {
      const full = options.full === true;
      if (!(full ? can.exportFull : can.exportZip)) throw new ArchiveError('archive export is not available', undefined, undefined, { key: 'unavailable' });
      try {
        return { blob: await client.archive(name, full), filename: savedName(options, name, full ? '.zip' : '-files.zip') };
      } catch (e) {
        return fail(e);
      }
    },
    async exportClaudeDesign(name: string, options: { title?: string; filename?: string } = {}): Promise<Exported & { filename: string }> {
      if (!can.exportClaudeDesign) throw new ArchiveError('Claude Design export is not available', undefined, undefined, { key: 'unavailable' });
      try {
        return { ...(await client.claudeDesign(name)), filename: savedName(options, name, '-claude-design.zip') };
      } catch (e) {
        return fail(e);
      }
    },
    /** Import one file. Rejects with `ArchiveError`; nothing is shown and nothing is refetched. */
    async importFile(file: File): Promise<ArchiveImportResult> {
      if (!can.import) throw new ArchiveError('archive import is not available', undefined, undefined, { key: 'unavailable' });
      if (!can.importClaudeDesign && await isClaudeDesignPackage(file)) throw new ArchiveError('this server does not import Claude Design packages', undefined, undefined, { key: 'claudeDesignUnsupported' });
      if (pptxIn === 'browser' && (/\.pptx$/i.test(file.name) || file.type.includes('presentationml'))) return importPowerPoint(file);
      try {
        const r = await client.importArchive(file, newName?.());
        return { ...r, source: r.pptx ? 'pptx' : r.claudeDesign ? 'claude-design' : 'zip' };
      } catch (e) {
        return fail(e);
      }
    },
  };
}
