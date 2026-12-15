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

/** A failed import: the HTTP status when the server answered, and a PowerPoint's diagnostics when it refused one. */
export class ArchiveError extends Error {
  constructor(message: string, readonly status: number | undefined, readonly diagnostics: NonNullable<Imported['pptx']>['diagnostics'] | undefined, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ArchiveError';
  }
}

export interface ArchiveHelperOptions {
  /** the host's `health.backendCapabilities`; each gate needs its flag spelled out, a missing map opens none */
  capabilities: BackendCapabilities | undefined;
  /** the folder name for an imported project (a UUID, say); never derived from a title */
  newName?: () => string;
}

/** What a project can be saved as and loaded from, gated one flag at a time. No UI: the host saves the Blob and says the notes. */
export function createArchiveHelper(client: Pick<ApiClient, 'archive' | 'claudeDesign' | 'importArchive'>, { capabilities: caps, newName }: ArchiveHelperOptions) {
  const on = (key: keyof BackendCapabilities) => caps !== undefined && backendSupports(caps, key);
  const can = {
    /** the project's files as a ZIP */
    exportZip: caps?.archive === true,
    /** the ZIP with its local state too (change log, installed design systems) */
    exportFull: caps?.archive === true && caps.archiveFull === true,
    /** a Claude Design package: a server export, so it needs `export` as well */
    exportClaudeDesign: caps?.archive === true && caps.export === true,
    /** a ZIP, Claude Design package or PowerPoint deck becomes a new project */
    import: on('importArchive') && caps?.write === true && caps.createProject === true,
  };
  const accept = '.zip,.pptx,application/zip,application/vnd.openxmlformats-officedocument.presentationml.presentation';
  const fail = (e: unknown): never => {
    const err = e as Error & { status?: number; body?: { diagnostics?: NonNullable<Imported['pptx']>['diagnostics'] } };
    throw new ArchiveError(err.message, typeof err.status === 'number' ? err.status : undefined, err.body?.diagnostics, { cause: e });
  };
  return {
    can,
    /** the `accept` of a file input, and the extensions it lists */
    accept,
    extensions: ['.zip', '.pptx'] as const,
    async exportZip(name: string, options: { full?: boolean } = {}): Promise<{ blob: Blob; filename: string }> {
      const full = options.full === true;
      if (!(full ? can.exportFull : can.exportZip)) throw new ArchiveError('archive export is not available', undefined, undefined);
      try {
        return { blob: await client.archive(name, full), filename: full ? `${name}.zip` : `${name}-files.zip` };
      } catch (e) {
        return fail(e);
      }
    },
    async exportClaudeDesign(name: string): Promise<Exported & { filename: string }> {
      if (!can.exportClaudeDesign) throw new ArchiveError('Claude Design export is not available', undefined, undefined);
      try {
        return { ...(await client.claudeDesign(name)), filename: `${name}-claude-design.zip` };
      } catch (e) {
        return fail(e);
      }
    },
    /** Import one file. Rejects with `ArchiveError`; nothing is shown and nothing is refetched. */
    async importFile(file: File): Promise<ArchiveImportResult> {
      if (!can.import) throw new ArchiveError('archive import is not available', undefined, undefined);
      try {
        const r = await client.importArchive(file, newName?.());
        return { ...r, source: r.pptx ? 'pptx' : r.claudeDesign ? 'claude-design' : 'zip' };
      } catch (e) {
        return fail(e);
      }
    },
  };
}
