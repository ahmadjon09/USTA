/**
 * API types mirrored from the web app (`lib/types.ts`) — same field names,
 * same status enum, so the mobile screens speak the exact server contract.
 */

export type EquipmentStatus = 'repairing' | 'ready' | 'unrepaired' | 'returned';

export const EQUIPMENT_STATUSES: EquipmentStatus[] = [
  'repairing',
  'ready',
  'unrepaired',
  'returned',
];

/** Same labels as the web `words` dictionary. */
export const STATUS_LABELS: Record<EquipmentStatus, string> = {
  repairing: 'Ta’mirlanmoqda',
  ready: 'Tayyor',
  unrepaired: 'Tuzatilmadi',
  returned: 'Topshirilgan',
};

export interface EquipmentImage {
  id: string;
  url: string;
}

export interface Equipment {
  id: string;
  shortId: string;
  publicToken: string;
  orderNumber: string;
  name: string;
  serialNumber: string;
  ownerName: string;
  phone: string;
  organizationId: string | null;
  organizationName: string;
  organizationDistrictId?: string | null;
  issue: string;
  status: EquipmentStatus;
  photoId: string | null;
  photoUrl: string | null;
  receiptId: string | null;
  receiptUrl: string | null;
  photos: EquipmentImage[];
  receipts: EquipmentImage[];
  breakdownAt: string;
  createdAt: string;
  updatedAt: string;
  repairedAt: string | null;
  unrepairedAt: string | null;
  returnedAt: string | null;
  version: number;
  createdByName: string;
  repairNote: string;
  accessories: string[];
}

export interface EquipmentPage {
  items: Equipment[];
  total: number;
  page: number;
  pageSize: number;
}

export interface User {
  id: string;
  fullName: string;
  phone: string;
  role: 'admin' | 'worker';
  avatarUrl: string | null;
  active: boolean;
}

export interface Workspace {
  id: string;
  name: string;
  city: string;
  requireHandoverPhoto: boolean;
  voiceAssistantEnabled: boolean;
  dataVersion: number;
}

export interface Organization {
  id: string;
  name: string;
  districtId?: string | null;
  equipmentCount: number;
  phone?: string;
}

export interface District {
  id: string;
  name: string;
}

export interface SparePart {
  id: string;
  name: string;
}

export interface Summary {
  total: number;
  repairing: number;
  ready: number;
  unrepaired: number;
  returned: number;
  thisMonth: number;
  weekReceived: number;
  weekReturned: number;
}

/** Shape of `GET /api/bootstrap` (initial signed-in payload). */
export interface Bootstrap {
  user: User;
  workspace: Workspace;
  equipment: EquipmentPage;
  summary: Summary;
  organizations: Organization[];
  spareParts: SparePart[];
  workers: User[];
  organizationDirectory?: { districts: District[] };
}
