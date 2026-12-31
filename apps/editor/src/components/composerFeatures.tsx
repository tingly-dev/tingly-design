import { canCallApi } from '../api';
import type { ReactNode, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { toggleChat, useStore } from '../store';
import { hostComposer, type ComposerContext, type ComposerFeature, type ComposerSlot } from '../sdk/runtime';
import { BarTools, HeadButton, NewConversationButton } from './AgentBar';
import { useChat } from './ChatPane';
import { ImageToggle } from './ImageToggle';
import { PermissionMode } from './PermissionMode';
import { KindRequestSetup } from './KindRequest';
import { ReferencesChip } from './References';
import { DockLeft, DockRight } from './icons';

/**
 * The request bar draws only registered controls (.design/composer.md §5): these are the editor's own,
 * registered like a host's (`DesignProvider`'s `agent.composer`), which adds its own and may leave any of
 * these out by id. A control nobody registers is not there.
 */
export const DESIGN_COMPOSER: ComposerFeature[] = [
  { id: 'design.enterHint', slot: 'tools', order: 0, when: (c) => !c.inPane && c.focused && !c.running && !c.disabled && !c.text.includes('\n'), Component: EnterHint },
  { id: 'design.dock', slot: 'tools', order: 10, Component: DockButton },
  { id: 'design.newConversation', slot: 'tools', order: 20, Component: NewConversationButton },
  { id: 'design.barTools', slot: 'tools', order: 30, when: (c) => !c.inPane, Component: BarTools },
  // references are other work a run may read: a file opened on its own is given that file only
  { id: 'design.references', slot: 'options', order: 10, when: () => canCallApi('setReferences'), Component: ReferencesChip },
  { id: 'design.imageGen', slot: 'options', order: 20, Component: ImageToggle },
  // the run's permission mode, Tingly Box's picker; the request carries it
  { id: 'design.permission', slot: 'options', order: 30, Component: PermissionMode },
  { id: 'design.setup', slot: 'setup', order: 0, when: () => useStore.getState().health?.claudeCli === false, Component: KindRequestSetup },
];

/** The target chip a kind's bar names (what this request is about), as the head's first control. */
export const targetFeature = (head: RefObject<ReactNode>): ComposerFeature => ({ id: 'design.target', slot: 'head', order: 0, Component: () => <>{head.current}</> });

/** The bar's controls now: the editor's and the host's, without the omitted, those whose `when` fails, in order. */
export function composerFeatures(own: ComposerFeature[], ctx: ComposerContext): ComposerFeature[] {
  const config = hostComposer();
  const omit = new Set(config?.omit ?? []);
  return [...own, ...DESIGN_COMPOSER, ...(config?.features ?? [])]
    .filter((f) => !omit.has(f.id) && (!f.when || f.when(ctx)))
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
}

/** The controls of one slot, drawn. */
export function ComposerSlotItems({ features, slot, ctx }: { features: ComposerFeature[]; slot: ComposerSlot; ctx: ComposerContext }) {
  return (
    <>
      {features
        .flatMap(({ id, slot: at, Component }) => (at === slot && Component ? [<Component key={id} ctx={ctx} />] : []))}
    </>
  );
}

/** The Enter hint: quiet, only while the box has the keyboard, in the head row where it costs no height. */
function EnterHint() {
  const { t } = useTranslation();
  return (
    <span className="head-hint" title={t('prompt.bar.enterHint')}>
      {t('prompt.bar.enterHint')}
    </span>
  );
}

/**
 * Moves the request bar between the bottom of the work and the foot of the right column's Agent
 * tab (#668). Whether that tab is showing is the position, and the pane is remembered per kind in
 * this browser, so the bar comes back where the person left it.
 */
function DockButton() {
  const { t } = useTranslation();
  const inPane = !!useChat().composer;
  const kind = useStore((s) => s.kind);
  if (!kind) return null;
  const label = inPane ? t('prompt.bar.float') : t('prompt.bar.dock');
  return (
    <HeadButton className="dock" label={label} onClick={toggleChat}>
      {inPane ? <DockRight /> : <DockLeft />}
    </HeadButton>
  );
}
