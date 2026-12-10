import { useTranslation } from 'react-i18next';
import { sceneFile, type MotionJson } from '@dc/core';
import { motionOf, setPieceNote } from './motion';
import { notesOf, setNotesIn } from '../slides/slides';
import { NoteBox } from '../NoteBox';
import { display, useStore } from '../../store';
import type { MotionInfo } from './MotionFrame';

/** The piece's note, and the note of the scene on the stage. */
export function MotionNotes({ motion, scenes, sceneId }: { motion: MotionJson; scenes: Record<string, string>; sceneId: string | undefined }) {
  const { t } = useTranslation();
  return (
    <div className="mnotes">
      <label>
        <span>{t('motion.notes.piece')}</span>
        <NoteBox
          className="snotes"
          saved={motion.note ?? ''}
          current={() => motionOf().note ?? ''}
          onSave={setPieceNote}
          placeholder={t('motion.notes.piecePlaceholder')}
          label={t('motion.notes.pieceLabel')}
        />
      </label>
      {sceneId && scenes[sceneId] !== undefined && (
        <label>
          <span>{t('motion.notes.scene', { id: sceneId })}</span>
          <NoteBox
            key={sceneId}
            className="snotes"
            saved={notesOf(scenes[sceneId])}
            current={() => notesOf(display(useStore.getState(), sceneFile(sceneId)))}
            onSave={(v) => setNotesIn(sceneFile(sceneId), v)}
            placeholder={t('motion.notes.scenePlaceholder')}
            label={t('motion.notes.sceneLabel', { id: sceneId })}
          />
        </label>
      )}
    </div>
  );
}

/** What the player found wrong with the piece, scene by scene, and what is wrong with its sound. */
export function MotionIssues({ info, sound = [] }: { info: MotionInfo | null; sound?: { level: string; message: string }[] }) {
  const { t } = useTranslation();
  const items = [
    ...(info?.issues ?? []).map((i) => ({ level: i.level, message: i.message, where: i.scene })),
    ...sound.map((i) => ({ level: i.level, message: i.message, where: t('motion.stage.sound') })),
  ];
  return (
    <div className="missues">
      {items.length ? (
        <ul>
          {items.map((i, n) => (
            <li key={n} className={i.level}>
              <b>{i.where}</b> {i.message}
            </li>
          ))}
        </ul>
      ) : (
        <p>{t('motion.stage.noIssues')}</p>
      )}
    </div>
  );
}
