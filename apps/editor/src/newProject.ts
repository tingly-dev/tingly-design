import * as kit from '@dc/editor-kit/newProject';
import { api } from './api';

/** The New-dialog helpers live in @dc/editor-kit; this path wires them to this window's client. */
export const { checkDataFile } = kit;
export const applyNewOptions = (project: string, opts: kit.NewOptions) => kit.applyNewOptions(api, project, opts);
export type { NewOptions } from '@dc/editor-kit/newProject';
