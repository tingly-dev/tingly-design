/**
 * What the inspector shows for a score clip on the Sound lane (`.design/music-score.md`): the score
 * in a few words, its sections and parts, and the few things a person changes by hand: the tempo,
 * which parts play and a part's loudness. The notes themselves are the agent's: this is not a
 * score editor, and "Edit in code" is the file.
 */
import { useTranslation } from 'react-i18next';
import { parseScore, scoreDuration, scoreIssues } from '@dc/core';
import { display, useStore } from '../../store';
import { Field, Row } from '../panel/fields';
import { editScore } from './motion';
import { scoreBankMissing } from '../../experimental';

export function ScorePanel({ file }: { file: string }) {
  const { t } = useTranslation();
  const text = useStore((s) => display(s, file));
  const score = parseScore(text);
  if (!score) return <p className="hint">{t('motion.score.unreadable')}</p>;
  const errors = scoreIssues(score).some((i) => i.level === 'error');
  const bars = score.sections.reduce((n, x) => n + (Number(x.bars) || 0), 0);
  return (
    <div className="scorepanel">
      <h4>{t('motion.score.heading')}</h4>
      {scoreBankMissing() && (
        <p className="hint scorebank" role="note">
          {t('motion.score.needsBank')}
        </p>
      )}
      <p className="hint" style={{ marginTop: 0 }}>
        {errors ? t('motion.score.invalid') : t('motion.score.summary', { bpm: score.bpm, key: score.key ?? 'C major', bars, seconds: scoreDuration(score).toFixed(1) })}
      </p>
      <Row label={t('motion.score.tempo')}>
        <Field
          value={String(score.bpm ?? '')}
          unit="bpm"
          label={t('motion.score.tempo')}
          onCommit={(v) => {
            const n = Number(v);
            if (Number.isFinite(n) && n >= 30 && n <= 300) editScore(file, (raw) => void (raw.bpm = Math.round(n)));
          }}
        />
      </Row>
      <ul className="scoresections" aria-label={t('motion.score.sections')}>
        {score.sections.map((x) => (
          <li key={x.name}>
            <b>{x.name}</b> · {x.bars} · {Math.round((x.energy ?? 0.7) * 100)}%
          </li>
        ))}
      </ul>
      <div className="scoreparts" role="group" aria-label={t('motion.score.parts')}>
        {score.parts.map((p, i) => (
          <label key={p.id} className="scorepart">
            <input type="checkbox" checked={p.mute !== true} aria-label={t('motion.score.play', { id: p.id })} onChange={(e) => editScore(file, (raw) => void ((raw.parts as { mute?: boolean }[])[i].mute = e.target.checked ? undefined : true))} />
            <span>{p.id}</span>
            <span className="hint">{p.inst}</span>
          </label>
        ))}
      </div>
    </div>
  );
}
