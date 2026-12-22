import common from './common';
import appearance from './appearance';
import errors from './errors';
import launcher from './launcher';
import prompt from './prompt';
import aiSettings from './aiSettings';
import importer from './importer';
import app from './app';
import canvas from './canvas';
import files from './files';
import panel from './panel';
import expand from './expand';
import slides from './slides';
import motion from './motion';
import ds from './ds';
import docs from './docs';
import dash from './dash';
import importReport from './importReport';
import starter from './starter';
import cli from './cli';
import claudeDesign from './claudeDesign';
import review from './review';
import linked from './linked';
import search from './search';
import templates from './templates';
import palette from './palette';
import versions from './versions';
import prototype from './prototype';
import crossKind from './crossKind';
import mdfile from './mdfile';
import type en from '../en';
import type { Locale } from '../../types';

export default {
  common,
  appearance,
  errors,
  launcher,
  prompt,
  aiSettings,
  importer,
  app,
  canvas,
  files,
  panel,
  expand,
  slides,
  motion,
  ds,
  docs,
  dash,
  importReport,
  starter,
  cli,
  claudeDesign,
  review,
  linked,
  search,
  templates,
  palette,
  versions,
  prototype,
  crossKind,
  mdfile,
} satisfies Locale<typeof en>;
