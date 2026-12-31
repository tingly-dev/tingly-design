// Ported from tingly-box frontend/packages/transcript/src/messageDetail.ts @ ccda4bc0b. Synced by packages/ui/scripts/sync-tingly-box.mjs; edit it in Tingly Box and run that again.
import type { CommandPayload, TranscriptBlock } from './model';

export type MessageDetail = 'detailed' | 'concise';

/** Filter only after calls, results and requests have been paired. Keep block
 * indexes stable for trajectory anchors, and never discard a request/decision.
 * Failed commands remain visible as errors; other lifecycle notes stay detailed. */
export function conciseBlock(block: TranscriptBlock): TranscriptBlock | null {
    if (block.type === 'activity' || block.type === 'system') return null;
    if (block.type === 'command' && (block.message.payload as CommandPayload | undefined)?.state !== 'failed') return null;
    return block;
}
