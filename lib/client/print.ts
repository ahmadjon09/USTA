/**
 * USTAXONA: PRINT MODULE
 *
 * Browser labels are laid out for one landscape 58 × 40 mm sticker.
 * The content card is capped at 54 × 36 mm, leaving a real 2 mm inset on
 * every edge. Single, batch and calibration prints share this page contract.
 *
 * Keep print.css in sync with these dimensions. Browser CSS cannot override
 * the printer driver's selected stock size; configure the driver to 58 × 40 mm.
 */

import { readLocal } from './storage';

// ─── Fixed browser-print page contract ──────────────────────────────────────

/** Physical sticker: one 58 × 40 mm page per label. */
export const LABEL_PAGE_WIDTH_MM = 58;
export const LABEL_PAGE_HEIGHT_MM = 40;

/** Maximum content box: 2 mm of clearance on every side of the sticker. */
export const LABEL_SAFE_WIDTH_MM = 54;
export const LABEL_SAFE_HEIGHT_MM = 36;

/**
 * Legacy orientations stay in the type for compatibility with older callers
 * and calibration screens. Normal label printing now normalizes old 90° values
 * to horizontal so stale settings cannot turn a 58 × 40 mm label into a column.
 */
export type LabelOrientation =
  | 'horizontal'
  | 'upside-down'
  | 'vertical'
  | 'vertical-reverse'
  | 'portrait'
  | 'portrait-reverse';

export const LABEL_ORIENTATION_KEY = 'xolt-label-orientation';

/** Only orientations that preserve the 58 × 40 mm landscape stock are offered. */
export const LABEL_ORIENTATION_OPTIONS: { value: LabelOrientation; key: string }[] = [
  { value: 'horizontal', key: 'labelOrientationHorizontal' },
  { value: 'upside-down', key: 'labelOrientationUpsideDown' },
];

const ORIENTATION_CLASS: Record<LabelOrientation, string> = {
  horizontal: 'label-orientation-horizontal',
  'upside-down': 'label-orientation-upside-down',
  vertical: 'label-orientation-vertical',
  'vertical-reverse': 'label-orientation-vertical-reverse',
  portrait: 'label-orientation-portrait',
  'portrait-reverse': 'label-orientation-portrait-reverse',
};

export type LabelRotationResult = 'upright' | 'cw' | 'ccw' | 'flip';
export const LABEL_ROTATION_FIX: Record<LabelRotationResult, LabelOrientation> = {
  upright: 'horizontal',
  cw: 'vertical-reverse',
  ccw: 'vertical',
  flip: 'upside-down',
};

/** Every supported browser page request stays at the actual sticker size. */
export const LABEL_PAGE_BOX: Record<LabelOrientation, { width: number; height: number }> = {
  horizontal: { width: LABEL_PAGE_WIDTH_MM, height: LABEL_PAGE_HEIGHT_MM },
  'upside-down': { width: LABEL_PAGE_WIDTH_MM, height: LABEL_PAGE_HEIGHT_MM },
  vertical: { width: LABEL_PAGE_WIDTH_MM, height: LABEL_PAGE_HEIGHT_MM },
  'vertical-reverse': { width: LABEL_PAGE_WIDTH_MM, height: LABEL_PAGE_HEIGHT_MM },
  portrait: { width: LABEL_PAGE_WIDTH_MM, height: LABEL_PAGE_HEIGHT_MM },
  'portrait-reverse': { width: LABEL_PAGE_WIDTH_MM, height: LABEL_PAGE_HEIGHT_MM },
};

/**
 * Old installations may have a saved `vertical` or `portrait` value. Ignore
 * those legacy values for normal labels; the physical 58 × 40 mm stock is
 * landscape. A 180° flip remains available if a particular driver needs it.
 */
export function readLabelOrientation(): LabelOrientation {
  try {
    const saved = readLocal(LABEL_ORIENTATION_KEY);
    if (saved === 'upside-down') return saved;
  } catch {
    // Storage may be denied; use the fixed landscape default.
  }
  return 'horizontal';
}

function applyPrintClasses(rootId: string, orientation: LabelOrientation): () => void {
  const orientationClasses = Object.values(ORIENTATION_CLASS);
  document.body.classList.remove(
    'printing-labels',
    'printing-thermal-print-root',
    'printing-label-print-root',
    ...orientationClasses,
  );

  const classes = ['printing-labels', `printing-${rootId}`, ORIENTATION_CLASS[orientation]];
  document.body.classList.add(...classes);

  // Keep the page rule fixed even if an older global stylesheet sets another
  // size. The CSS file declares the same size as a no-JS/print fallback.
  document.getElementById('xolt-label-page-box')?.remove();
  const pageStyle = document.createElement('style');
  pageStyle.id = 'xolt-label-page-box';
  pageStyle.textContent = `@page { size: ${LABEL_PAGE_WIDTH_MM}mm ${LABEL_PAGE_HEIGHT_MM}mm; margin: 0; }`;
  (document.head ?? document.body).append(pageStyle);

  return () => {
    document.body.classList.remove(...classes);
    pageStyle.remove();
  };
}

// ─── Shared label card ──────────────────────────────────────────────────────

export interface ThermalLabelDetails {
  name?: string;
  ownerName?: string;
  phone?: string;
}

interface LabelCardContent extends ThermalLabelDetails {
  orderNumber: string;
  shortId: string;
  qrSrc: string;
  workspaceName?: string;
  logoUrl?: string | null;
}

function buildLabelCard(content: LabelCardContent, images: HTMLImageElement[]): HTMLElement {
  const card = document.createElement('section');
  card.className = 'print-label';

  const head = document.createElement('header');
  head.className = 'print-label-head';

  const brand = document.createElement('div');
  brand.className = 'print-label-brand';

  if (content.logoUrl) {
    const logo = document.createElement('img');
    logo.className = 'print-label-logo';
    logo.src = content.logoUrl;
    logo.alt = '';
    brand.append(logo);
    images.push(logo);
  }

  const heading = document.createElement('h2');
  heading.textContent = content.workspaceName?.trim() || 'Ustaxona';
  brand.append(heading);

  const order = document.createElement('span');
  order.className = 'print-label-order';
  order.textContent = `#${content.orderNumber}`;
  head.append(brand, order);

  const qr = document.createElement('div');
  qr.className = 'print-label-qr';

  const qrImage = document.createElement('img');
  qrImage.className = 'print-label-qr-img';
  qrImage.src = content.qrSrc;
  qrImage.alt = 'QR';
  images.push(qrImage);

  const short = document.createElement('p');
  short.className = 'print-label-short';
  short.textContent = content.shortId;
  qr.append(qrImage, short);

  const info = document.createElement('div');
  info.className = 'print-label-info';

  if (content.name?.trim()) {
    const device = document.createElement('h3');
    device.className = 'print-label-device';
    device.textContent = content.name.trim();
    info.append(device);
  }
  if (content.ownerName?.trim()) {
    const owner = document.createElement('p');
    owner.className = 'print-label-owner';
    owner.textContent = content.ownerName.trim();
    info.append(owner);
  }
  if (content.phone?.trim()) {
    const phone = document.createElement('p');
    phone.className = 'print-label-phone';
    phone.textContent = content.phone.trim();
    info.append(phone);
  }

  // Landscape label: device information on the left, QR on the right.
  const body = document.createElement('div');
  body.className = 'print-label-body';
  body.append(info, qr);
  card.append(head, body);

  // The sticker carries only the device information: the old "scan to see the
  // status" caption was removed because the QR code is self-explanatory and
  // the line stole space from the owner/phone details.
  return card;
}

function createPage(orientation: LabelOrientation): HTMLDivElement {
  const page = document.createElement('div');
  page.className = 'print-label-page';
  page.dataset.orientation = orientation;
  return page;
}

async function finishPrint(
  root: HTMLElement,
  rootId: string,
  images: HTMLImageElement[],
  orientation: LabelOrientation,
): Promise<void> {
  // Clear remnants from a print dialog that did not dispatch `afterprint`.
  document.getElementById('thermal-print-root')?.remove();
  document.getElementById('label-print-root')?.remove();

  document.body.append(root);
  const resetClasses = applyPrintClasses(rootId, orientation);
  let cleaned = false;
  let fallbackTimer = 0;

  const clean = () => {
    if (cleaned) return;
    cleaned = true;
    if (fallbackTimer) window.clearTimeout(fallbackTimer);
    window.removeEventListener('afterprint', clean);
    root.remove();
    resetClasses();
  };

  // Wait for QR/logo images, fonts, and one layout pass before opening print.
  await Promise.all(
    images.map((image) =>
      typeof image.decode === 'function'
        ? image.decode().catch(() => undefined)
        : Promise.resolve(),
    ),
  );
  await document.fonts?.ready.catch(() => undefined);
  await new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
  });

  window.addEventListener('afterprint', clean, { once: true });
  fallbackTimer = window.setTimeout(clean, 60_000);

  try {
    window.print();
  } catch (error) {
    clean();
    throw error;
  }
}

/** Print one 58 × 40 mm label, with all content constrained to 54 × 36 mm. */
export async function printBrowserLabel(
  canvas: HTMLCanvasElement,
  orderNumber: string,
  shortId: string,
  workspaceName?: string,
  logoUrl?: string | null,
  details?: ThermalLabelDetails,
): Promise<void> {
  const orientation = readLabelOrientation();
  const root = createPage(orientation);
  root.id = 'thermal-print-root';
  const images: HTMLImageElement[] = [];

  root.append(
    buildLabelCard(
      {
        orderNumber,
        shortId,
        qrSrc: canvas.toDataURL('image/png'),
        workspaceName,
        logoUrl,
        ...(details ?? {}),
      },
      images,
    ),
  );

  await finishPrint(root, 'thermal-print-root', images, orientation);
}

export interface LabelSheetItem {
  orderNumber: string;
  shortId: string;
  name: string;
  ownerName: string;
  /** Pre-formatted for display. */
  phone: string;
  publicUrl: string;
}

export interface LabelSheetText {
  client?: string;
  phone?: string;
  workspaceName?: string;
  logoUrl?: string | null;
}

/** Print a batch: exactly one 58 × 40 mm page for each item. */
export async function printBrowserLabelSheet(
  items: LabelSheetItem[],
  text: LabelSheetText,
): Promise<void> {
  if (!items.length) return;

  const qr = await import('qrcode');
  const root = document.createElement('div');
  root.id = 'label-print-root';
  const images: HTMLImageElement[] = [];
  const orientation = readLabelOrientation();

  for (const item of items) {
    const page = createPage(orientation);
    page.append(
      buildLabelCard(
        {
          orderNumber: item.orderNumber,
          shortId: item.shortId,
          qrSrc: await qr.toDataURL(item.publicUrl, {
            width: 512,
            margin: 1,
            errorCorrectionLevel: 'M',
            color: { dark: '#000000', light: '#ffffff' },
          }),
          workspaceName: text.workspaceName,
          logoUrl: text.logoUrl,
          name: item.name,
          ownerName: item.ownerName,
          phone: item.phone,
        },
        images,
      ),
    );
    root.append(page);
  }

  await finishPrint(root, 'label-print-root', images, orientation);
}

/** Print a 58 × 40 mm calibration sticker; the inner frame is 54 × 36 mm. */
export async function printLabelTest(orientation: LabelOrientation, label: string): Promise<void> {
  const root = createPage(orientation);
  root.id = 'label-print-root';

  const card = document.createElement('section');
  card.className = 'print-label print-label-test';

  const frame = document.createElement('div');
  frame.className = 'print-label-test-frame';

  const arrow = document.createElement('span');
  arrow.className = 'print-label-test-arrow';
  arrow.textContent = '↑';

  const size = document.createElement('strong');
  size.className = 'print-label-test-size';
  size.textContent = `${LABEL_SAFE_WIDTH_MM} × ${LABEL_SAFE_HEIGHT_MM} mm`;

  const mode = document.createElement('span');
  mode.className = 'print-label-test-mode';
  mode.textContent = label;

  const ruler = document.createElement('div');
  ruler.className = 'print-label-test-ruler';
  const rulerText = document.createElement('small');
  rulerText.textContent = '10 mm';
  ruler.append(rulerText);

  const note = document.createElement('small');
  note.className = 'print-label-test-note';
  note.textContent = 'Sinov yorlig‘i · Ustaxona';

  frame.append(arrow, size, mode, ruler, note);
  card.append(frame);
  root.append(card);

  await finishPrint(root, 'label-print-root', [], orientation);
}
