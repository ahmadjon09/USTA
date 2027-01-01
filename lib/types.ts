import type { AiStatus, EquipmentAiAction } from './ai-fields';

export type Locale = 'latn' | 'cyrl' | 'ru';
export type Role = 'admin' | 'worker';
/**
 * Lifecycle of one device.
 *
 * `repairing`  accepted, work in progress
 * `ready`      fixed, waiting for the owner
 * `unrepaired` the workshop concluded it cannot be fixed, also waiting for the
 *              owner ("Tuzatilmadi")
 * `returned`   handed back, the order is closed
 */
export type EquipmentStatus = 'repairing' | 'ready' | 'unrepaired' | 'returned';
/** Every status the API accepts; the single source of truth for the enums. */
export const EQUIPMENT_STATUSES = ['repairing', 'ready', 'unrepaired', 'returned'] as const;
/** Shared reference data, not an inventory of individual workshop devices. */
export interface EquipmentReference {
  id: string;
  nameUz: string;
  nameRu: string;
  nameEn: string;
  aliases: string[];
}
export type DeviceKind = 'phone' | 'laptop' | 'printer' | 'monitor' | 'appliance' | 'other';
/** A spare part typed by staff; offered as a suggestion on the next intake. */
export interface SparePart {
  id: string;
  name: string;
  /** How often it was handed in; higher entries are suggested first. */
  usageCount: number;
  /** Tracked stock; null/undefined means "not tracked" (legacy rows). */
  stockQuantity?: number | null;
  /** Unit price in so'm; null/undefined means no price is known. */
  price?: number | null;
}
/** Where a change came from; stored on audit rows (migration 0022). */
export type AuditSource = 'web' | 'mcp';
/** Attribution context passed through the shared service layer. */
export interface AuditMeta {
  source?: AuditSource;
  clientId?: string | null;
  clientName?: string | null;
}
/** One spare part consumed by a repair visit. */
export interface RepairPartUse {
  name: string;
  quantity: number;
  /** Unit price in so'm when the workshop tracks it. */
  price?: number | null;
}
/**
 * One repair visit (migration 0022). A device that comes back after being
 * returned gets a new entry; earlier entries stay untouched.
 */
export interface RepairEntry {
  id: string;
  equipmentId: string;
  actorId: string | null;
  actorName: string;
  actorPhone: string | null;
  source: AuditSource;
  clientId: string | null;
  clientName: string | null;
  /** Markdown: what was actually fixed. */
  fixed: string;
  /** Markdown: free-form notes of this visit. */
  notes: string;
  parts: RepairPartUse[];
  outcome: 'in_progress' | 'repaired' | 'unrepaired';
  createdAt: string;
}
/** Input of a filed repair entry (ids/timestamps are assigned by the repo). */
export interface RepairEntryInput {
  actor: User;
  source: AuditSource;
  clientId?: string | null;
  clientName?: string | null;
  fixed: string;
  notes: string;
  parts: RepairPartUse[];
  outcome: RepairEntry['outcome'];
}
/** Stock movement result of consuming a part during a repair. */
export interface SparePartConsumption {
  name: string;
  requested: number;
  /** Stock before the repair; null when the part is not tracked. */
  before: number | null;
  /** Stock after the repair; null when untracked or unknown. */
  after: number | null;
  tracked: boolean;
}
/** One append-only audit row (migration 0022). */
export interface AuditEntry {
  id: string;
  workspaceId: string;
  actorId: string | null;
  actorName: string;
  actorRole: string | null;
  source: AuditSource;
  clientId: string | null;
  clientName: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  createdAt: string;
}
/** Audit row input; id and timestamp are assigned by the repository. */
export interface AuditEntryInput {
  actorId: string | null;
  actorName: string;
  actorRole?: string | null;
  source: AuditSource;
  clientId?: string | null;
  clientName?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  summary?: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}
export interface AuditQuery {
  page?: number;
  limit?: number;
  entityType?: string;
  entityId?: string;
  actorId?: string;
  source?: AuditSource;
  action?: string;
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
export interface QrPageSettings {
  showPhoto: boolean;
  showTimeline: boolean;
  showAcceptedBy: boolean;
  theme: 'clinical' | 'minimal';
}
export const DEFAULT_QR_PAGE_SETTINGS: QrPageSettings = {
  showPhoto: true,
  showTimeline: true,
  showAcceptedBy: true,
  theme: 'clinical',
};
export interface Workspace {
  id: string;
  name: string;
  city: string;
  requireHandoverPhoto: boolean;
  /** Workspace-wide, admin-controlled Gemini intake assistant. Off by default. */
  voiceAssistantEnabled: boolean;
  logoId?: string | null;
  logoUrl?: string | null;
  qrSettings?: QrPageSettings;
  dataVersion: number;
}
export interface OrganizationChoice {
  id: string;
  name: string;
  /** Null/missing for older organizations and those outside the directory. */
  districtId?: string | null;
}
export interface Organization extends OrganizationChoice {
  equipmentCount: number;
  phone?: string;
}
export interface OrganizationUpdate {
  name: string;
  /** Omit to keep the current district, or pass null to clear it. */
  districtId?: string | null;
}
export interface ServiceDistrict {
  id: string;
  name: string;
}
export interface InstitutionReference extends OrganizationChoice {
  districtId: string;
}
/** The reference directory and this workspace’s saved names, loaded on startup. */
export interface OrganizationDirectory {
  districts: ServiceDistrict[];
  institutions: InstitutionReference[];
  saved: OrganizationChoice[];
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
  /** Where the change was made; legacy rows read as 'web'. */
  source?: AuditSource;
  clientId?: string | null;
  clientName?: string | null;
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
  /**
   * When the technician marked the device "Tuzatilmadi". Mutually exclusive with
   * `repairedAt`: exactly one of the two closes the repair stage, and the value
   * survives the 24-hour audit purge so the date stays printable.
   */
  unrepairedAt: string | null;
  returnedAt: string | null;
  version: number;
  /** Staff member who accepted (saved) the device; set from the session user. */
  createdById: string;
  createdByName: string;
  createdByPhone: string;
  createdByAvatarUrl: string | null;
  /** Optional note written after the repair: what was actually done. */
  repairNote: string;
  /** Cables and parts handed in with the device; returned with it. */
  accessories: string[];
  /** Internal soft-delete marker; omitted from API projections. */
  deletedAt?: string | null;
  /** Set when the device is kept in the archive rather than deleted. */
  archivedAt?: string | null;
  /**
   * MCP/AI suggestion fields (D1 migration 0020). Only the Remote MCP server
   * writes them; an administrator merges a draft into `name`/`issue` (approve)
   * or discards it (reject). The real fields above are never touched by a tool.
   */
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
  /** Complete AI audit, newest first, on device detail responses. */
  aiActions?: EquipmentAiAction[];
  /** Last editor snapshot (migration 0022); absent on legacy rows. */
  updatedById?: string | null;
  updatedByName?: string | null;
  updatedByPhone?: string | null;
  /** Repair visits, newest first; a repeat repair adds a row, never edits. */
  repairEntries?: RepairEntry[];
  logs?: RepairLog[];
}
/** Response of `POST /api/equipment/:id/ai/approve`. */
export interface EquipmentAiApproveResult {
  equipment: Equipment;
  /** Which real fields the approval actually merged (false = left untouched). */
  applied: { name: boolean; issue: boolean };
}
export interface PublicEquipment {
  qrSettings: QrPageSettings;
  shortId: string;
  orderNumber: string;
  name: string;
  status: EquipmentStatus;
  breakdownAt: string;
  createdAt: string;
  repairedAt: string | null;
  /** Shown on the customer page when the device could not be repaired. */
  unrepairedAt: string | null;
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
  /** Omit for legacy clients, or pass null to choose an unscoped organization. */
  organizationDistrictId?: string | null;
  issue: string;
  photoId: string | null;
  /** Optional for legacy clients; when present it is the complete photo order. */
  photoIds?: string[];
  breakdownAt?: string;
  kind?: DeviceKind;
  /** Free-form accessories (suggested per device name, custom entries allowed). */
  accessories?: string[];
}
export interface EquipmentUpdate extends Partial<EquipmentInput> {
  version: number;
  status?: EquipmentStatus;
  receiptId?: string | null;
  receiptIds?: string[];
  /** What was fixed, or why the device could not be repaired. */
  repairNote?: string;
  /** Archive without deleting the device, or restore it to the active lists. */
  archived?: boolean;
}
export interface ListQuery {
  search?: string;
  organizationId?: string;
  status?: EquipmentStatus;
  page?: number;
  limit?: number;
  sort?: 'newest' | 'oldest';
  created?: CreationDateFilter;
  /** `true` selects only archived devices; omitted/false selects active ones. */
  archived?: boolean;
  /** MCP helper: only rows without any AI suggestion yet. */
  onlyMissingAi?: boolean;
  /** MCP/feed helper: only devices with (or without) an issued contract. */
  contractIssued?: boolean;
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
  /** Devices the workshop could not repair, still waiting for their owner. */
  unrepaired: number;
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
   * Spare parts the workshop typed earlier. Delivered with the bootstrap
   * payload so the accessory suggestions filter them locally: one request on
   * first load, no per-keystroke traffic.
   */
  spareParts: SparePart[];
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
