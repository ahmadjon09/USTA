import type { VoiceFieldDraft } from '@/lib/voice-assistant';

/**
 * Tiny in-memory bridge between the always-visible voice bubble and the intake
 * form. A voice command can arrive while the add form is closed: the bubble
 * queues a draft, opens the ordinary modal, and the form consumes it on mount.
 * Nothing here is persisted or written to the repository.
 */
export interface VoiceFormDraft extends VoiceFieldDraft {
  organizationDistrictId?: string | null;
}

/** Same shape the intake form uses to mark AI-authored fields. */
export interface VoiceFieldEvent {
  field:
    | 'name'
    | 'serialNumber'
    | 'ownerName'
    | 'phone'
    | 'organizationName'
    | 'issue'
    | 'accessories'
    | 'tuman'
    | 'organizationDistrictId';
  value: string | string[];
  optionId?: string | null;
  resetOrganization?: boolean;
}

let pending: VoiceFormDraft | null = null;
let current: VoiceFormDraft | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

export function publishVoiceDraft(draft: VoiceFormDraft | null) {
  current = draft;
  notify();
}

export function currentVoiceDraft() {
  return current;
}

/** Queue a draft for the next form that mounts. */
export function queueVoiceDraft(draft: VoiceFormDraft) {
  pending = draft;
  notify();
}

/** Called once by the form when it is ready to display a dictated draft. */
export function takeVoiceDraft() {
  const next = pending;
  pending = null;
  return next;
}

export function subscribeVoiceDraft(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
