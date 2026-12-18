import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { legacyBackend, supports } from '../../sdk/runtime';
import { api } from '../../api';
import { toast } from '../../toasts';
import { Dialog } from '../Dialog';
import { KindIcon } from '@dc/portal/kinds';
import { TemplatePicker, type TemplateArt, type TemplatesProps } from './TemplatePicker';
import { Preview } from './Preview';
import { open } from './recent';
import { FolderPicker, showEnd, useShowEnd } from './FolderPicker';
import { CreateForm, isFolderPath, useFolderInfo, type NewDialogProps } from './CreateForm';

/** The standalone gallery draws each template live in the sandbox runtime, as the launcher's cards do. */
const LiveArt: TemplateArt = ({ preview, width }) => <Preview p={preview} project="" width={width} />;
const LiveTemplates = (props: TemplatesProps) => <TemplatePicker {...props} Art={LiveArt} />;

export function NewDialog(props: NewDialogProps) {
  return <CreateForm {...props} client={api} templates={supports('templates') ? LiveTemplates : undefined} native={legacyBackend()}
    onCreated={(name, warnings) => {
      for (const message of warnings) toast(message, 'error');
      open(name);
    }} />;
}

/**
 * Opens a project folder that lives anywhere on disk. The folder stays where it is; the
 * launcher only remembers it. A folder with no project yet leads to New project, aimed there.
 */
export function OpenFolderDialog({ onClose, onCreateHere, onOpened }: { onClose: () => void; onCreateHere: (path: string) => void; onOpened: () => void }) {
  const { t } = useTranslation();
  const [path, setPath] = useState('');
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const typed = path.trim();
  const pathRef = useShowEnd(path);
  const usable = isFolderPath(typed);
  const info = useFolderInfo(api, usable ? typed : null);
  const ready = !!info && info !== 'checking' && !('error' in info) && !info.unreadable;
  const submit = async () => {
    if (!ready || busy) return;
    if (info.state === 'free') return onCreateHere(typed);
    if (info.state === 'group') {
      setBusy(true);
      try {
        await api.openFolder(typed);
        onOpened();
      } catch (e) {
        setBusy(false);
        toast((e as Error).message, 'error');
      }
      return;
    }
    if (info.state !== 'project') return;
    setBusy(true);
    try {
      open((await api.link(typed)).name);
    } catch (e) {
      setBusy(false);
      toast((e as Error).message, 'error');
    }
  };
  const status = !typed
    ? t('launcher.folder.hint')
    : !usable
      ? t('launcher.folder.needPath')
      : !info || info === 'checking'
        ? t('launcher.folder.checking')
        : 'error' in info
          ? info.error
          : info.unreadable
            ? t('launcher.folder.unreadable', { path: info.path })
            : info.state === 'project'
              ? info.name
                ? t('launcher.folder.listed', { kind: t(`launcher.kind.${info.kind!}.name`), name: info.name })
                : t('launcher.folder.found', { kind: t(`launcher.kind.${info.kind!}.name`) })
              : info.state === 'group'
                ? t(info.group ? 'launcher.folder.groupListed' : 'launcher.folder.groupFound', { count: info.members!.length, names: info.members!.slice(0, 4).map((m) => m.name).join(', ') + (info.members!.length > 4 ? ', …' : ''), folder: info.path.split('/').filter(Boolean).pop() })
                : info.state === 'free'
                  ? info.staleLink
                    ? t('launcher.folder.staleLink', { path: info.path })
                    : t('launcher.folder.empty', { path: info.path })
                  : info.state === 'busy'
                    ? t('launcher.folder.noProject', { path: info.path })
                    : t('launcher.new.pathFile', { path: info.path });
  return (
    <>
      <Dialog label={t('launcher.folder.title')} className="lopen" onClose={onClose} onSubmit={() => void submit()}>
        <p className="kblurb">{t('launcher.folder.blurb')}</p>
        <div className="where">
          <input ref={pathRef} autoFocus className="input mono" aria-label={t('launcher.folder.label')} placeholder={t('launcher.folder.placeholder')} value={path} onChange={(e) => setPath(e.target.value)} onBlur={showEnd} spellCheck={false} />
          <button type="button" className="btn" data-browse="" onClick={() => setPicking(true)}>
            {t('launcher.folder.browse')}
          </button>
        </div>
        <div className={`folder-state${ready ? ` s-${info.state}` : ''}`} role="status" data-state={ready ? info.state : undefined}>
          {ready && info.state === 'project' && <KindIcon kind={info.kind!} size={14} />}
          <span>{status}</span>
        </div>
        <footer>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button className="btn primary" type="submit" disabled={!ready || busy || (info.state !== 'project' && info.state !== 'free' && !(info.state === 'group' && !info.group))}>
            {ready && info.state === 'free' ? t('launcher.folder.createHere') : t('common.open')}
          </button>
        </footer>
      </Dialog>
      {picking && <FolderPicker client={api} start={usable ? typed : ''} onClose={() => setPicking(false)} onPick={(p) => { setPath(p); setPicking(false); }} />}
    </>
  );
}
