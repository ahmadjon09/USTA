'use client';
import type { AiPrintPayload } from '@/lib/ai-print';
import { printBrowserLabel } from '@/lib/client/print';

/** Run the same browser print page used by the equipment modal's Print button. */
export async function printAiLabel(payload: AiPrintPayload) {
  const canvas = document.createElement('canvas');
  const qr = await import('qrcode');
  const link = payload.publicToken
    ? `${window.location.origin}/q/${payload.publicToken}`
    : `USTAXONA · ${payload.name} · ${payload.phone}`;
  await qr.toCanvas(canvas, link, {
    width: 256,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: '#17291d', light: '#ffffff' },
  });
  await printBrowserLabel(
    canvas,
    payload.orderNumber,
    payload.shortId,
    payload.workspaceName,
    payload.logoUrl,
    { name: payload.name, ownerName: payload.ownerName, phone: payload.phone },
  );
}
