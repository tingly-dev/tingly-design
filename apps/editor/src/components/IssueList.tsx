import type { SlideIssue } from '@dc/core';
import { useStore } from '../store';

/** A checker's findings: level-coloured rows that select the element they name, or one hint when there are none. */
export function IssueList({ issues, file, valid }: { issues: SlideIssue[]; file: string; valid: string }) {
  if (!issues.length) return <p className="hint" style={{ margin: 0 }}>{valid}</p>;
  return (
    <ul className="issue-list">
      {issues.map((i, n) => (
        <li key={n} className={i.level} onClick={() => i.tid !== null && useStore.setState({ selection: { kind: 'el', file, tid: i.tid } })}>
          {i.message}
        </li>
      ))}
    </ul>
  );
}
