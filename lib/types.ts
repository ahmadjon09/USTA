export type Locale = 'latn' | 'cyrl';
export type Role = 'admin' | 'worker';
export type EquipmentStatus = 'repairing' | 'ready' | 'returned';
export type DeviceKind = 'phone' | 'laptop' | 'printer' | 'monitor' | 'appliance' | 'other';
export interface User {
  id: string;
  workspaceId: string;
  fullName: string;
  phone: string;
  role: Role;
  avatarUrl: string | null;
  active: boolean;
  createdAt: string;
}
export interface UserCredential extends User {
  passwordHash: string;
}
export interface Workspace {
  id: string;
  name: string;
  city: string;
  requireHandoverPhoto: boolean;
  dataVersion: number;
}
export interface Organization {
  id: string;
  name: string;
  equipmentCount: number;
  phone?: string;
}
export interface RepairLog {
  id: string;
  equipmentId: string;
  equipmentName: string;
  orderNumber: string;
  actorName: string;
  action: 'created' | 'status_changed' | 'updated';
  fromStatus: EquipmentStatus | null;
  toStatus: EquipmentStatus;
  createdAt: string;
  changes: Record<string, unknown>;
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
  issue: string;
  status: EquipmentStatus;
  kind: DeviceKind;
  photoId: string | null;
  photoUrl: string | null;
  receiptId: string | null;
  receiptUrl: string | null;
  breakdownAt: string;
  createdAt: string;
  updatedAt: string;
  repairedAt: string | null;
  returnedAt: string | null;
  version: number;
  createdByName: string;
  logs?: RepairLog[];
}
export interface PublicEquipment {
  shortId: string;
  orderNumber: string;
  name: string;
  status: EquipmentStatus;
  breakdownAt: string;
  createdAt: string;
  repairedAt: string | null;
  returnedAt: string | null;
  workspaceName: string;
  /**
   * Token-scoped image address (`/api/public/<token>/photo`). The raw upload id
   * is never exposed, so the photo of one customer cannot be requested with the
   * token of another.
   */
  photoUrl: string | null;
}
export interface EquipmentInput {
  name: string;
  serialNumber: string;
  ownerName: string;
  phone: string;
  organizationName: string;
  issue: string;
  photoId: string | null;
  breakdownAt?: string;
  kind?: DeviceKind;
}
export interface EquipmentUpdate extends Partial<EquipmentInput> {
  version: number;
  status?: EquipmentStatus;
  receiptId?: string | null;
}
export interface ListQuery {
  search?: string;
  status?: EquipmentStatus;
  page?: number;
  limit?: number;
  sort?: 'newest' | 'oldest';
}
export interface EquipmentPage {
  items: Equipment[];
  total: number;
  page: number;
  pageSize: number;
}
export interface DayStat {
  date: string;
  received: number;
  returned: number;
}
export interface Summary {
  total: number;
  repairing: number;
  ready: number;
  returned: number;
  thisMonth: number;
  weekReceived: number;
  weekReturned: number;
  daily: DayStat[];
}
export interface Bootstrap {
  user: User;
  workspace: Workspace;
  equipment: EquipmentPage;
  summary: Summary;
  organizations: Organization[];
  workers: User[];
  activity: RepairLog[];
  demo: boolean;
}
export interface Upload {
  id: string;
  workspaceId: string;
  kind: 'equipment' | 'receipt' | 'avatar';
  url: string;
  mime: string;
  size: number;
  ownerId: string;
  /** Proxy URL for images stored in D1/R2; `url` keeps the external host URL. */
  path?: string | null;
  /** Base64 image bytes when the image lives in D1 (`/api/images/<id>`). */
  data?: string;
  /** Physical store: R2 bucket, imgbb, or the D1 row itself. Null on legacy rows. */
  storage?: 'r2' | 'imgbb' | 'd1' | null;
  /** Legacy field name used by demo data written before 0002. */
  demoData?: string;
}
export interface ExportPage {
  items: Equipment[];
  nextCursor: string | null;
  snapshot: string;
}
