import type { ProjectKind } from '@dc/core/kinds';
import { kind as enKinds } from '@dc/i18n/launcher/en';
import { kind as zhKinds } from '@dc/i18n/launcher/zh';
import { kind as ruKinds } from '@dc/i18n/launcher/ru';

/** Every built-in word of the portal blocks. A host may replace any of them with `labels`. */
export interface PortalLabels {
  untitled: string;
  /** a row's or card's accessible name; `{title}` and `{kind}` */
  open: string;
  /** the ⋯ button; `{title}` */
  more: string;
  rename: string;
  renameLabel: string;
  renameHint: string;
  duplicate: string;
  trash: string;
  emptyList: string;
  trashEmpty: string;
  /** `{when}` is a relative time */
  trashDeleted: string;
  restore: string;
  newProject: string;
  /** the toolbar: the tab strip's accessible name, the "all" tab, search, sort (one word per order), view switch and the trash button */
  tabsLabel: string;
  tabAll: string;
  searchPlaceholder: string;
  searchLabel: string;
  sortLabel: string;
  sortRecent: string;
  sortModified: string;
  sortKind: string;
  sortName: string;
  viewLabel: string;
  viewList: string;
  viewGrid: string;
  trashButton: string;
  /** per kind: the singular name, the menu entry, one line and the count forms (`{count}`) */
  kinds: Record<ProjectKind, { name: string; new: string; blurb: string; count: Partial<Record<Intl.LDMLPluralRule, string>> & { other: string } }>;
}

const KINDS = ['design', 'slides', 'design-system', 'dashboard', 'docs', 'motion'] as const satisfies readonly ProjectKind[];

type Source = Record<ProjectKind, { name: string; new: string; blurb: string }>;
const kinds = (names: Source, count: Record<ProjectKind, PortalLabels['kinds'][ProjectKind]['count']>): PortalLabels['kinds'] =>
  Object.fromEntries(KINDS.map((k) => [k, { name: names[k].name, new: names[k].new, blurb: names[k].blurb, count: count[k] }])) as PortalLabels['kinds'];

const en: PortalLabels = {
  untitled: 'Untitled',
  open: 'Open {title} ({kind})',
  more: 'Actions for {title}',
  rename: 'Rename',
  renameLabel: 'Title',
  renameHint: 'Only the title changes.',
  duplicate: 'Duplicate',
  trash: 'Move to trash',
  emptyList: 'No projects yet.',
  trashEmpty: 'The trash is empty.',
  trashDeleted: 'Deleted {when}',
  restore: 'Restore',
  newProject: 'New project',
  tabsLabel: 'Filter by type',
  tabAll: 'All',
  searchPlaceholder: 'Search titles, folders or kinds',
  searchLabel: 'Search projects',
  sortLabel: 'Sort',
  sortRecent: 'Recent',
  sortModified: 'Modified',
  sortKind: 'Kind',
  sortName: 'Name',
  viewLabel: 'View',
  viewList: 'List',
  viewGrid: 'Cards',
  trashButton: 'Recently deleted',
  kinds: kinds(enKinds as unknown as Source, {
    design: { one: '{count} artboard', other: '{count} artboards' },
    slides: { one: '{count} slide', other: '{count} slides' },
    'design-system': { one: '{count} component', other: '{count} components' },
    dashboard: { one: '{count} dataset', other: '{count} datasets' },
    docs: { one: '{count} page', other: '{count} pages' },
    motion: { one: '{count} scene', other: '{count} scenes' },
  }),
};

const zh: PortalLabels = {
  untitled: '未命名',
  open: '打开 {title}（{kind}）',
  more: '{title} 的操作',
  rename: '重命名',
  renameLabel: '标题',
  renameHint: '只改标题。',
  duplicate: '创建副本',
  trash: '移到回收站',
  emptyList: '还没有项目。',
  trashEmpty: '回收站是空的。',
  trashDeleted: '{when}删除',
  restore: '恢复',
  newProject: '新建项目',
  tabsLabel: '按类型筛选',
  tabAll: '全部',
  searchPlaceholder: '搜索标题、文件夹或类型',
  searchLabel: '搜索项目',
  sortLabel: '排序',
  sortRecent: '最近',
  sortModified: '修改时间',
  sortKind: '类型',
  sortName: '名称',
  viewLabel: '视图',
  viewList: '列表',
  viewGrid: '卡片',
  trashButton: '最近删除',
  kinds: kinds(zhKinds as unknown as Source, {
    design: { other: '{count} 个画板' },
    slides: { other: '{count} 张幻灯片' },
    'design-system': { other: '{count} 个组件' },
    dashboard: { other: '{count} 个数据集' },
    docs: { other: '{count} 页' },
    motion: { other: '{count} 个场景' },
  }),
};

const ru: PortalLabels = {
  untitled: 'Без названия',
  open: 'Открыть {title} ({kind})',
  more: 'Действия: {title}',
  rename: 'Переименовать',
  renameLabel: 'Название',
  renameHint: 'Меняется только название.',
  duplicate: 'Создать копию',
  trash: 'В корзину',
  emptyList: 'Проектов пока нет.',
  trashEmpty: 'Корзина пуста.',
  trashDeleted: 'Удалено {when}',
  restore: 'Восстановить',
  newProject: 'Новый проект',
  tabsLabel: 'Фильтр по типу',
  tabAll: 'Все',
  searchPlaceholder: 'Поиск по названиям, папкам и типам',
  searchLabel: 'Поиск проектов',
  sortLabel: 'Сортировка',
  sortRecent: 'Недавние',
  sortModified: 'Изменённые',
  sortKind: 'Тип',
  sortName: 'Название',
  viewLabel: 'Вид',
  viewList: 'Список',
  viewGrid: 'Карточки',
  trashButton: 'Недавно удалённые',
  kinds: kinds(ruKinds as unknown as Source, {
    design: { one: '{count} артборд', few: '{count} артборда', many: '{count} артбордов', other: '{count} артборда' },
    slides: { one: '{count} слайд', few: '{count} слайда', many: '{count} слайдов', other: '{count} слайда' },
    'design-system': { one: '{count} компонент', few: '{count} компонента', many: '{count} компонентов', other: '{count} компонента' },
    dashboard: { one: '{count} набор данных', few: '{count} набора данных', many: '{count} наборов данных', other: '{count} набора данных' },
    docs: { one: '{count} страница', few: '{count} страницы', many: '{count} страниц', other: '{count} страницы' },
    motion: { one: '{count} сцена', few: '{count} сцены', many: '{count} сцен', other: '{count} сцены' },
  }),
};

export type PortalLocale = 'en' | 'zh' | 'ru';
export type PortalLabelOverrides = Partial<Omit<PortalLabels, 'kinds'>> & { kinds?: { [K in ProjectKind]?: Partial<PortalLabels['kinds'][K]> } };

export function portalLocale(tag: string | undefined): PortalLocale {
  const t = (tag ?? '').toLowerCase();
  return /^zh(?:[-_]|$)/.test(t) ? 'zh' : /^ru(?:[-_]|$)/.test(t) ? 'ru' : 'en';
}

/** The words for a locale tag, with the host's own wording on top. */
export function resolvePortalLabels(locale?: string, overrides?: PortalLabelOverrides): PortalLabels {
  const base = { en, zh, ru }[portalLocale(locale)];
  if (!overrides) return base;
  const kindsOut = { ...base.kinds };
  for (const k of KINDS) if (overrides.kinds?.[k]) kindsOut[k] = { ...base.kinds[k], ...overrides.kinds[k] } as PortalLabels['kinds'][ProjectKind];
  return { ...base, ...(overrides as Partial<PortalLabels>), kinds: kindsOut };
}

export function fill(text: string, vars: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

export function countText(labels: PortalLabels, kind: ProjectKind, count: number, locale?: string): string {
  const forms = labels.kinds[kind].count;
  let rule: Intl.LDMLPluralRule = 'other';
  try {
    rule = new Intl.PluralRules(locale || 'en').select(count);
  } catch {
    // an unknown tag counts as English
  }
  return fill(forms[rule] ?? forms.other, { count });
}

/** "5 minutes ago" in the host's language, from the platform's own tables. */
export function agoText(iso: string | null | undefined, locale?: string, now = Date.now()): string {
  if (!iso) return '';
  const at = new Date(iso).getTime();
  if (Number.isNaN(at)) return '';
  const s = Math.round((at - now) / 1000);
  let f: Intl.RelativeTimeFormat;
  try {
    f = new Intl.RelativeTimeFormat(locale || 'en', { numeric: 'auto' });
  } catch {
    f = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  }
  const abs = Math.abs(s);
  if (abs < 60) return f.format(0, 'second');
  if (abs < 3600) return f.format(Math.round(s / 60), 'minute');
  if (abs < 86400) return f.format(Math.round(s / 3600), 'hour');
  if (abs < 86400 * 30) return f.format(Math.round(s / 86400), 'day');
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
