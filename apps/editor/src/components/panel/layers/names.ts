import type { TFunction } from 'i18next';
import type { NoteEntry } from '@dc/core';

/**
 * The names a layer row wears, by itself: a core role / note kind → its i18n key, its icon, and the
 * one-line note text. Pure functions and tables only; the tree, its rows and its drag order stay in
 * `LayerTree.tsx` and are untouched.
 */

/** A layer's role (core's names) → its key under `panel.role`. */
const ROLE_KEY = {
  Column: 'column',
  Row: 'row',
  Grid: 'grid',
  Text: 'text',
  Image: 'image',
  Vector: 'vector',
  Button: 'button',
  Input: 'input',
  Link: 'link',
  'Repeating group': 'repeatingGroup',
  Condition: 'condition',
  Component: 'component',
  Group: 'group',
  Shape: 'shape',
  Embed: 'embed',
  Artboard: 'artboard',
  Icon: 'icon',
  Connector: 'connector',
  Table: 'table',
  Notes: 'notes',
  Slide: 'slide',
  Scene: 'scene',
} as const;

export function roleName(t: TFunction, role: string): string {
  const key = ROLE_KEY[role as keyof typeof ROLE_KEY];
  return key ? t(`panel.role.${key}`) : role;
}

export function itemName(t: TFunction, n: NoteEntry): string {
  switch (n.kind) {
    case 'title1':
      return t('panel.item.title');
    case 'rect':
      return t('panel.item.rect');
    case 'oval':
      return t('panel.item.oval');
    case 'line':
      return t('panel.item.line');
    case 'arrow':
      return t('panel.item.arrow');
    case 'pen':
      return t('panel.item.pen');
    case 'image':
      return t('panel.item.image');
    case 'section':
      return n.name?.trim() || t('panel.item.section');
    case 'link':
      return t('panel.item.link');
    default:
      return t('panel.item.note');
  }
}

const ITEM_ICON: Record<string, string> = {
  title1: 'Title',
  rect: 'Rectangle',
  oval: 'Oval',
  line: 'Line',
  arrow: 'Arrow',
  pen: 'Drawing',
  image: 'Image',
  section: 'Frame',
  link: 'Link',
};

/** The icon a canvas note wears, by its kind. */
export function itemIcon(kind: string | undefined): string {
  return ITEM_ICON[kind ?? ''] ?? 'Note';
}

/** The icon a layer role wears in the tree. */
export function layerIcon(role: string): string {
  return role === 'Slide' ? 'Artboard' : role === 'Notes' ? 'Note' : role === 'Connector' ? 'Arrow' : role;
}

export function firstLine(t?: string): string {
  const s = (t ?? '').trim().split('\n')[0] ?? '';
  return s.length > 28 ? s.slice(0, 27) + '…' : s;
}
