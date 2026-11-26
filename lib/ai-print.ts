/** Shared payload for label/check printing requested by an AI assistant. */
export interface AiPrintPayload {
  orderNumber: string;
  shortId: string;
  /** Present for saved equipment; drafts use a local placeholder QR value. */
  publicToken?: string | null;
  name: string;
  ownerName: string;
  phone: string;
  workspaceName?: string;
  logoUrl?: string | null;
}

export function draftPrintPayload(
  input: {
    name: string;
    phone: string;
    ownerName?: string;
    orderNumber?: string;
  },
  workspace: { name: string; logoUrl?: string | null },
): AiPrintPayload {
  return {
    orderNumber: (input.orderNumber || '000000').slice(0, 20),
    shortId: 'YANGI',
    publicToken: null,
    name: input.name.slice(0, 160),
    ownerName: (input.ownerName || '').slice(0, 120),
    phone: input.phone.slice(0, 30),
    workspaceName: workspace.name,
    logoUrl: workspace.logoUrl ?? null,
  };
}
