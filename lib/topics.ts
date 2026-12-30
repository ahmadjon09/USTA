import type { Equipment, EquipmentStatus, Locale, RepairLog, User } from './types';
import type { EquipmentAiAction, EquipmentAiSnapshot } from './ai-fields';

export const TOPICS_PATH = '/topics/';
export const TOPICS_ORIGIN = 'https://tel.xolt.uz';
export const TOPICS_BACKEND = 'https://xolt.uz';
export const TOPICS_UNASSIGNED = '_unassigned';
export const TOPICS_ALL_ORGANIZATIONS = '_all';
export const TOPICS_NO_ORGANIZATION = '_no_org';
export const TOPIC_GROUP_PAGE_SIZE = 30;
export const TOPIC_MESSAGE_PAGE_SIZE = 16;
export const TOPICS_RECENT_SIZE = 5;
export const TOPICS_CONTEXT_HEADER = 'x-topics-viewer';
export const TOPICS_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const TOPICS_DISTRICT = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface TopicDistrict {
  id: string | null;
  name: string;
  organizationCount: number;
  equipmentCount: number;
  activeCount: number;
  unreadCount: number;
}
export interface TopicOrganization {
  id: string | null;
  name: string;
  equipmentCount: number;
  unreadCount: number;
  latestAt: string;
}
export interface TopicScope {
  districtId: string | null;
  organizationId: string | null;
}
export interface TopicContract {
  issuedAt: string;
  note: string;
  /** Snapshot of the administrator who first issued the contract. */
  issuedById?: string | null;
  issuedByName?: string | null;
  issuedByPhone?: string | null;
  /** Snapshot of the administrator who last corrected it. */
  updatedById?: string | null;
  updatedByName?: string | null;
  updatedAt?: string | null;
}
export const TOPIC_CONTRACT_FILTERS = ['issued', 'pending'] as const;
export type TopicContractFilter = (typeof TOPIC_CONTRACT_FILTERS)[number];

export interface TopicMessage extends TopicScope, Partial<EquipmentAiSnapshot> {
  id: string;
  name: string;
  organizationName: string;
  serialNumber: string;
  version: number;
  orderNumber: string;
  status: EquipmentStatus;
  issue: string;
  repairNote: string;
  photoUrl: string | null;
  receiptUrl: string | null;
  returnedAt: string | null;
  createdAt: string;
  updatedAt: string;
  unread: boolean;
  contract: TopicContract | null;
}
export interface TopicReadResult {
  marked: number;
  through: string;
}
export interface TopicMessagePage {
  items: TopicMessage[];
  before: string | null;
}
export interface TopicMessageQuery {
  scope?: Omit<TopicScope, 'organizationId'> & { organizationId?: string | null };
  status?: EquipmentStatus;
  contract?: TopicContractFilter;
  before?: string;
  search?: string;
  limit: number;
}
export interface TopicOrganizationPage {
  items: TopicOrganization[];
  nextPage: number | null;
}
export type TopicViewer = Pick<User, 'id' | 'workspaceId' | 'fullName' | 'role' | 'avatarUrl'>;
export interface TopicsOverview {
  viewer: TopicViewer;
  workspaceName: string;
  requireHandoverPhoto: boolean;
  locale: Locale;
  demo: boolean;
  districts: TopicDistrict[];
  recent: TopicMessage[];
}
export type TopicHistory = Pick<
  RepairLog,
  'id' | 'action' | 'createdAt' | 'actorName' | 'fromStatus' | 'toStatus'
> & {
  repairNote?: string;
  issue?: string;
};
export type TopicDevice = Pick<
  Equipment,
  | 'id'
  | 'name'
  | 'orderNumber'
  | 'serialNumber'
  | 'ownerName'
  | 'phone'
  | 'organizationId'
  | 'organizationName'
  | 'organizationDistrictId'
  | 'status'
  | 'issue'
  | 'repairNote'
  | 'createdAt'
  | 'updatedAt'
  | 'breakdownAt'
  | 'repairedAt'
  | 'unrepairedAt'
  | 'returnedAt'
  | 'photos'
  | 'receipts'
  | 'photoUrl'
  | 'accessories'
  | 'createdByName'
  | 'version'
> &
  Partial<EquipmentAiSnapshot> & {
    history: TopicHistory[];
    contract: TopicContract | null;
    aiActions?: EquipmentAiAction[];
  };

export const topicViewerKey = (viewer: Pick<TopicViewer, 'workspaceId' | 'id'>) =>
  `${viewer.workspaceId}:${viewer.id}`;

export const topicDistrictKey = (id: string | null | undefined) => id ?? TOPICS_UNASSIGNED;
export const topicOrganizationKey = (id: string | null) => id ?? TOPICS_NO_ORGANIZATION;

export const TOPICS_UNASSIGNED_NAME = 'Hudud ko‘rsatilmagan';
export const TOPICS_NO_ORGANIZATION_NAME = 'Tashkilot ko‘rsatilmagan';
export const TOPICS_PREVIEW_TEXT_LIMIT = 320;
export const topicDevicePath = (id: string) => `/api/topics/devices/${id}`;
