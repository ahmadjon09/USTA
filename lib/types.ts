export type Locale = 'latn' | 'cyrl';
export type Role = 'admin' | 'worker';
export type EquipmentStatus = 'repairing' | 'ready' | 'returned';
export type DeviceKind = 'phone' | 'laptop' | 'printer' | 'monitor' | 'appliance' | 'other';
/** A manually maintained catalog entry: an extra device type or a spare part. */
export type CatalogKind = 'device' | 'part';
export interface CatalogItem {
  id: string;
  kind: CatalogKind;
  name: string;
  /** How often staff picked/typed it; higher entries are suggested first. */
  usageCount: number;
}
export type CreationDateFilter = 'today' | 'yesterday' | 'thisMonth';
/** Time window offered by the Excel export dialog. */
export type ExportPeriod = 'all' | 'month' | 'year' | 'custom';
/** Status/date filter applied to an export; both sides are half-open. */
export interface ExportFilter {
  status?: EquipmentStatus;
  /** Inclusive ISO timestamp lower bound (`created_at >= from`). */
  from?: string;
  /** Exclusive ISO timestamp upper bound (`created_at < to`). */
  to?: string;
}
export interface EquipmentImage {
  id: string;
  url: string;
}
export interface User {
  id: string;
  workspaceId: string;
  fullName: string;
  phone: string;
  role: Role;
  avatarUrl: string | null;
  active: boolean;
  createdAt: string;
  /** Internal soft-delete marker; omitted from API projections. */
  deletedAt?: string | null;
}
export interface UserCredential extends User {
  passwordHash: string;
}
export interface Workspace {
  id: string;
  name: string;
  city: string;
  requireHandoverPhoto: boolean;
  logoId?: string | null;
  logoUrl?: string | null;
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
  actorAvatarUrl: string | null;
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
  /** Primary photos kept for backwards-compatible API consumers. */
  photoId: string | null;
  photoUrl: string | null;
  receiptId: string | null;
  receiptUrl: string | null;
  /** Complete ordered galleries; the first item matches the primary photo. */
  photos: EquipmentImage[];
  receipts: EquipmentImage[];
  breakdownAt: string;
  createdAt: string;
  updatedAt: string;
  repairedAt: string | null;
  returnedAt: string | null;
  version: number;
  /** Staff member who accepted (saved) the device; set from the session user. */
  createdById: string;
  createdByName: string;
  createdByPhone: string;
  createdByAvatarUrl: string | null;
  /** Optional note written after the repair: what was actually done. */
  repairNote: string;
  /**
   * Free-form device type typed by staff ("Rentgen apparati"). Empty when the
   * device only uses one of the built-in `kind` families.
   */
  deviceType?: string;
  /** Cables and parts handed in with the device; returned with it. */
  accessories: string[];
  /** Internal soft-delete marker; omitted from API projections. */
  deletedAt?: string | null;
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
  /**
   * Staff member who accepted the device. The customer asked to see who is
   * responsible, so name, avatar and phone are shown on the tracking page.
   */
  acceptedBy: PublicAcceptedBy | null;
}
export interface PublicAcceptedBy {
  fullName: string;
  phone: string;
  avatarUrl: string | null;
}
export interface EquipmentInput {
  name: string;
  /** Optional at intake; the API stores 'xxxxxxxx' when it is empty. */
  serialNumber?: string;
  /** Optional at intake; the API stores '####' when it is empty. */
  ownerName?: string;
  phone: string;
  organizationName: string;
  issue: string;
  photoId: string | null;
  /** Optional for legacy clients; when present it is the complete photo order. */
  photoIds?: string[];
  breakdownAt?: string;
  kind?: DeviceKind;
  /** Custom device type from the workspace catalog; empty for built-in kinds. */
  deviceType?: string;
  /** Free-form accessories (suggested per device name, custom entries allowed). */
  accessories?: string[];
}
export interface EquipmentUpdate extends Partial<EquipmentInput> {
  version: number;
  status?: EquipmentStatus;
  receiptId?: string | null;
  receiptIds?: string[];
  /** Free-form repair summary; only meaningful once the device is repaired. */
  repairNote?: string;
}
export interface ListQuery {
  search?: string;
  status?: EquipmentStatus;
  page?: number;
  limit?: number;
  sort?: 'newest' | 'oldest';
  created?: CreationDateFilter;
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
  /**
   * Workspace catalog (extra device types and spare parts). Delivered with the
   * bootstrap payload so every autocomplete filters it locally: one request on
   * first load, no per-keystroke traffic.
   */
  catalog: CatalogItem[];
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
