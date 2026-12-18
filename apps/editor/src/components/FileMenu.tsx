import { canImportMaterial } from '../sdk/actions';
import { canCallApi } from '../api';
import { editorQuery, legacyBackend, showExports, supports } from '../sdk/runtime';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toast, useStore } from '../store';
import { SHOW_VIEW } from '../views';
import { ImportHere, importFilesLabel, materialOf, type ImportControls, type ImportTarget } from './ImportHere';
import { Menu, MenuDivider, MenuHeading, MenuHint, MenuItem } from './Menu';
import { offerExports } from '../headless';
import { saveClaudeDesign, saveProjectArchive } from '../projectArchive';
import { copyImage, saveImage } from '../imageExport';
import { t as tNow } from '../i18n';
import { Caret, CopyPicture, FileText, FileZip, Picture, Transfer, Linked } from './icons';

/**
 * Everything that moves files across the project's edge, in one place: one button in every
 * kind's bar, one menu with what can come in (what the project takes, and that a drop or a
 * paste works too) and what can go out (the formats this kind can save). A kind describes its
 * exports as a list of items; the menu, the wording and the way a failure shows are the same
 * everywhere, so nothing about moving files has to be hunted for in a different corner of each
 * editor. See .design/export-menu.md.
 */

export type { ExportItem } from './exportTypes';
import type { ExportItem } from './exportTypes';

/**
 * "Save as PNG" and "Copy as PNG" for one picture, as the pair every kind offers: the same labels,
 * icons and failure toasts. A kind gives what the picture shows (`hint`), the file name and how to
 * draw it; `rule` puts a rule above the pair when it starts a new family of formats.
 */
export function imageExportItems({ hint, name, make, disabled, rule }: { hint: string; name: string; make: () => Promise<Blob>; disabled?: boolean; rule?: boolean }): ExportItem[] {
  return [
    { id: 'png', label: tNow('common.transfer.label.png'), hint, icon: <Picture />, disabled, rule, run: async () => void (await saveImage(name, make)) },
    { id: 'copy-png', label: tNow('common.transfer.label.copyPng'), hint, icon: <CopyPicture />, disabled, run: async () => void (await copyImage(name, make)) },
  ];
}

export function FileMenu({
  target,
  label,
  items,
  button = 'icon',
  align = 'right',
  claudeDesign = false,
}: {
  target: ImportTarget;
  /** the kind as a noun in the language showing, for "Import into this {label}" */
  label: string;
  /** a function when the list depends on what is selected: it is read when the menu opens */
  items: ExportItem[] | (() => ExportItem[]);
  button?: 'icon' | 'text';
  align?: 'left' | 'right';
  /** this kind has an original Claude type with files to exchange (docs go through Markdown, motion has none; .design/claude-design-format.md) */
  claudeDesign?: boolean;
}) {
  const { t } = useTranslation();
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const controls = useRef<ImportControls | null>(null);
  const open = () => {
    const r = btn.current!.getBoundingClientRect();
    setPos({ x: align === 'right' ? r.right : r.left, y: r.bottom + 8 });
  };
  const close = () => setPos(null);
  // the command line runs the same items without opening the menu
  const kind = useStore((s) => s.kind);
  // the command line shows a part of the work through the kind's `SHOW_VIEW` before it runs an item
  const show = kind ? (SHOW_VIEW[kind] ?? undefined) : undefined;
  useEffect(() => showExports() ? offerExports(items, show) : undefined);
  const accepts = target.accepts.filter(m => canImportMaterial(kind, m));
  const imports = accepts.length > 0;
  if (!legacyBackend()) {
    const original = target;
    const partial = accepts.length !== original.accepts.length;
    target = {
      accepts,
      // linked pages need the server's own operation (`linkedPages`)
      ...(original.page && canCallApi('linkPage') ? { page: original.page } : {}),
      what: partial ? accepts.map(m => t(`importer.material.${m}`)).join(t('importer.listSeparator')) : original.what,
      run: (picked, at) => {
        // A drop can contain unsupported files too. Keep supporting files and
        // entry paths for HTML/Markdown, never forward a hidden PPTX to Slides.
        if (!partial) return original.run(picked, at);
        const files = picked.files.filter(f => {
          const material = materialOf(f.path);
          return material && accepts.includes(material);
        });
        return original.run({ ...picked, entry: '', pages: [], files }, at);
      },
    };
  }
  if (!showExports()) return imports ? <ImportHere target={target} label={label} button={button === 'text' ? 'text' : 'icon'} /> : null;
  const run = async (item: ExportItem) => {
    close();
    try {
      await item.run();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  const name = t(imports ? 'common.transfer.button' : 'common.transfer.export');
  const project = editorQuery().get('p');
  const own = pos ? (typeof items === 'function' ? items() : items) : [];
  const list: ExportItem[] = [...own];
  if (pos && project) {
    const rule = () => list.length === own.length && own.length > 0;
    if (claudeDesign && supports('claudeDesign')) list.push({ id: 'claude-design', rule: rule(), label: t('common.transfer.label.claudeDesign'), hint: t('common.transfer.hint.claudeDesign'), icon: <FileZip />, run: () => saveClaudeDesign(project) });
    if (supports('archiveFull')) list.push({ id: 'project', rule: rule(), label: t('common.transfer.label.project'), hint: t('common.transfer.hint.project'), icon: <FileZip />, run: () => saveProjectArchive(project, true) });
    if (supports('archive')) list.push({ id: 'project-files', rule: rule(), label: t('common.transfer.label.projectFiles'), hint: t('common.transfer.hint.projectFiles'), icon: <FileZip />, run: () => saveProjectArchive(project, false) });
  }
  return (
    <>
      <button
        ref={btn}
        className={button === 'text' ? 'btn ghost' : 'tb'}
        aria-haspopup="menu"
        aria-expanded={!!pos}
        aria-label={name}
        title={imports ? t('common.transfer.buttonHint', { label }) : name}
        onClick={() => (pos ? close() : open())}
      >
        {button === 'text' ? (
          name
        ) : (
          <>
            <Transfer />
            <span className="caret">
              <Caret />
            </span>
          </>
        )}
      </button>
      {imports && <ImportHere target={target} label={label} button={false} controls={controls} />}
      {pos && (
        <Menu x={pos.x} y={pos.y} align={align} label={name} onClose={close}>
          {imports && <>
            <MenuHeading>{t('common.transfer.import')}</MenuHeading>
            <MenuItem
              label={importFilesLabel(t, target.accepts)}
              hint={`${target.what} ${target.accepts.includes('drawing') || target.accepts.includes('image') ? t('importer.here.dragOrPaste') : t('importer.here.drag')}`}
              icon={<FileText />}
              onSelect={() => {
                close();
                controls.current?.chooseFiles();
              }}
            />
            {(target.accepts.includes('page') || target.accepts.includes('markdown')) && (
              <MenuItem
                label={t('importer.here.importFolder')}
                icon={<FileText />}
                onSelect={() => {
                  close();
                  controls.current?.chooseFolder();
                }}
              />
            )}
            {target.page && (
              <MenuItem
                label={t('linked.menu')}
                hint={target.page.what}
                icon={<Linked />}
                onSelect={() => {
                  close();
                  controls.current?.pickProject();
                }}
              />
            )}
            <MenuDivider />
          </>}
          <MenuHeading>{t('common.transfer.export')}</MenuHeading>
          {list.length === 0 && <MenuHint faint>{t('common.transfer.exportNone')}</MenuHint>}
          {list.map((item) => (
            <div key={item.id}>
              {item.rule && <MenuDivider />}
              <MenuItem label={item.label} hint={item.hint} icon={item.icon} disabled={item.disabled} onSelect={() => void run(item)} />
            </div>
          ))}
        </Menu>
      )}
    </>
  );
}
