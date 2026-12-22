/**
 * What a command is run with and on. A module of its own because `commands.ts` loads the parts it
 * hands work to (`automaticPng.ts`), and they need these types back.
 */
import type { ProjectKind } from '@dc/core';
import type { Language } from '@dc/i18n';

export interface Ctx {
  lang: Language;
  /** Called inside this editor's own server (its `/mcp`): pages are drawn by this editor, never by one started beside it. */
  inServer?: boolean;
  signal?: AbortSignal;
  pngKey?: string;
  /**
   * Starts a server for a command that runs outside one (the command line). Set by `cli.ts`, so
   * this module never imports `serve.ts`; the MCP path never needs it.
   */
  startEditor?: () => Promise<{ url: string; close(): Promise<void> }>;
}

export interface Project {
  name: string;
  dir: string;
  kind: ProjectKind;
}
