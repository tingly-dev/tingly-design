import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { requestsOf, type AgentDecision, type AgentRequest, type TranscriptEntry } from '@dc/core';
import { answerRequest } from '../../claude';
import { agentSlot } from '../../sdk/runtime';
import { AskTool } from '../icons';

/**
 * The agent stopped to ask the person (.design/agent-host-integration.md): a tool it was not given.
 * One card while it waits (in the run card above its records and in the conversation turn), one line
 * once it is answered. Drawn on the "Conversation transcript" board of the UI canvas, section 6.
 */

/** What the call would do, in one line: the command, the address, the file or the pattern it names. */
export function requestDetail(input: unknown): string {
  if (!input || typeof input !== 'object') return '';
  const v = input as Record<string, unknown>;
  for (const k of ['command', 'url', 'file_path', 'path', 'pattern', 'query', 'description']) if (typeof v[k] === 'string' && v[k]) return v[k] as string;
  const json = JSON.stringify(v);
  return json === '{}' ? '' : json.slice(0, 200);
}

/** The card a waiting request shows: what the agent wants and the three answers; a host may draw it instead. */
export function RequestCard({ runId, request }: { runId: string; request: AgentRequest }) {
  const Hosted = agentSlot('RequestCard');
  if (Hosted) return <Hosted runId={runId} request={request} respond={(d) => answerRequest(runId, request.id, d)} />;
  return <OwnRequestCard runId={runId} request={request} />;
}

function OwnRequestCard({ runId, request }: { runId: string; request: AgentRequest }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const tool = request.tool || t('prompt.request.aTool');
  const detail = requestDetail(request.input);
  const answer = async (decision: { allow: boolean; scope?: 'once' | 'run' }) => {
    setBusy(true);
    // on success the server's decision event replaces this card with its line
    if (!(await answerRequest(runId, request.id, decision))) setBusy(false);
  };
  return (
    <div className="agent-request" role="group" aria-label={t('prompt.request.label')} data-request={request.id} onMouseDown={(e) => e.stopPropagation()}>
      <div className="agent-request-title">
        <AskTool />
        <span>{t('prompt.request.title', { tool })}</span>
      </div>
      {detail && (
        <code className="agent-request-detail" title={detail}>
          {detail}
        </code>
      )}
      {request.reason && <div className="agent-request-reason">{request.reason}</div>}
      <div className="agent-request-actions">
        <button className="btn primary sm" disabled={busy} onClick={() => answer({ allow: true, scope: 'once' })}>
          {t('prompt.request.allow')}
        </button>
        <button className="btn outline sm" disabled={busy} onClick={() => answer({ allow: true, scope: 'run' })}>
          {t('prompt.request.allowRun')}
        </button>
        <button className="btn ghost sm" disabled={busy} onClick={() => answer({ allow: false })}>
          {t('prompt.request.refuse')}
        </button>
      </div>
    </div>
  );
}

/** The one line a request leaves in the record: waiting, allowed (once or for the request) or refused. */
export function RequestLine({ request, decision }: { request: AgentRequest; decision?: AgentDecision }) {
  const { t } = useTranslation();
  const tool = request.tool || t('prompt.request.aTool');
  const [mark, tone, words] = !decision
    ? ['…', 'waiting', t('prompt.request.waiting', { tool })]
    : decision.allow
      ? ['✓', 'allowed', decision.scope === 'run' ? t('prompt.request.allowedRun', { tool }) : t('prompt.request.allowed', { tool })]
      : ['✕', decision.by === 'auto' ? 'auto' : 'refused', decision.by === 'auto' ? t('prompt.request.refusedAuto', { tool }) : t('prompt.request.refused', { tool })];
  return (
    <span className={`agent-request-line ${tone}`} data-state={tone}>
      <span aria-hidden="true">{mark}</span>
      <span>{words}</span>
    </span>
  );
}

/** The cards of a running turn's requests that still wait. */
export function PendingRequests({ runId, entries }: { runId: string; entries: TranscriptEntry[] }) {
  const open = requestsOf(entries).filter((r) => !r.decision);
  if (!open.length) return null;
  return (
    <div className="agent-requests">
      {open.map((r) => (
        <RequestCard key={r.request.id} runId={runId} request={r.request} />
      ))}
    </div>
  );
}
