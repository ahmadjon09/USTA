/**
 * Shared contract for the AI/MCP fields of an equipment record.
 *
 * These fields are written by the Remote MCP server (ChatGPT) and reviewed by an
 * administrator in the app. They are deliberately separate from the real record:
 * `model_ai` never replaces `name`, and `description_ai` never replaces `issue`
 * until a human presses "Asosiyga ko‘chirish" (approve).
 *
 * This module is pure data plus string helpers, so the browser bundle imports
 * the labels and limits without pulling in the server-side zod schemas
 * (see `lib/server/ai-fields.ts` for those).
 */

export type AiStatus = 'none' | 'draft' | 'approved' | 'rejected';

/** Every status the database CHECK constraint accepts. */
export const AI_STATUSES = ['none', 'draft', 'approved', 'rejected'] as const;
export type AiAction = Exclude<AiStatus, 'none'>;

export const AI_MODEL_MAX = 120;
export const AI_DESCRIPTION_MAX = 2000;
export const AI_SOURCE_MAX = 40;
/** How an MCP write identifies itself in `ai_source`. */
export const AI_SOURCE_MCP = 'chatgpt-mcp';
/** Human review actions are kept separate from the MCP connector identity. */
export const AI_SOURCE_WEB = 'web-app';

const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const INVISIBLE_CHARS = /[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g;
const HTML_TAG = /<\/?[a-zA-Z][^>]*>/g;

/**
 * Flatten untrusted model output into plain single-line text.
 *
 * The UI renders these values as text, so this is defence in depth rather than
 * the only XSS barrier: tags are removed, invisible bidi/zero-width characters
 * are dropped so a stored value cannot visually reorder a row, control
 * characters become spaces, and every run of whitespace collapses to one space.
 * Angle brackets that survived the tag pass are removed so no partial tag can
 * be assembled later by a different renderer.
 */
export function sanitizeAiText(value: string): string {
  return value
    .replace(CONTROL_CHARS, ' ')
    .replace(HTML_TAG, ' ')
    .replace(INVISIBLE_CHARS, '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** `''` and whitespace mean "no AI value", stored as SQL NULL. */
export function emptyToNull(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const clean = sanitizeAiText(value);
  return clean ? clean : null;
}

export interface EquipmentAiDraft {
  modelAi: string | null;
  descriptionAi: string | null;
}

/** A durable audit entry for one AI action. Actor/account names are snapshots. */
export interface EquipmentAiAction {
  id: string;
  action: AiAction;
  actorId: string | null;
  actorName: string | null;
  actorPhone: string | null;
  clientId: string | null;
  clientName: string | null;
  source: string;
  createdAt: string;
}

export interface EquipmentAiSnapshot extends EquipmentAiDraft {
  aiStatus: AiStatus;
  aiUpdatedAt: string | null;
  aiSource: string | null;
  /** Person/account that supplied the current suggestion. */
  aiActorId?: string | null;
  aiActorName?: string | null;
  aiActorPhone?: string | null;
  aiClientId?: string | null;
  aiClientName?: string | null;
  /** Administrator who last approved or rejected the suggestion. */
  aiReviewerId?: string | null;
  aiReviewerName?: string | null;
  aiReviewerPhone?: string | null;
}

/** Fields of an equipment record the AI card needs; `Equipment` satisfies it. */
export interface AiFieldsShape {
  modelAi?: string | null;
  descriptionAi?: string | null;
  aiStatus?: AiStatus;
  aiUpdatedAt?: string | null;
  aiSource?: string | null;
  aiActorId?: string | null;
  aiActorName?: string | null;
  aiActorPhone?: string | null;
  aiClientId?: string | null;
  aiClientName?: string | null;
  aiReviewerId?: string | null;
  aiReviewerName?: string | null;
  aiReviewerPhone?: string | null;
  aiActions?: EquipmentAiAction[];
}

/** True when at least one AI field carries text; the UI card is hidden otherwise. */
export function hasAiDraft(record: AiFieldsShape | null | undefined) {
  if (!record) return false;
  return !!emptyToNull(record.modelAi) || !!emptyToNull(record.descriptionAi);
}

/** Which drafts still need an administrator decision. */
export function isAiPending(record: AiFieldsShape | null | undefined) {
  return record?.aiStatus === 'draft';
}
