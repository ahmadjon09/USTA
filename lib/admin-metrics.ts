import type { DeviceKind, EquipmentStatus, Upload } from './types';

export const STATISTICS_PERIODS = ['all', 'month', 'year'] as const;
export type StatisticsPeriod = (typeof STATISTICS_PERIODS)[number];
export const NO_DISTRICT = '_unassigned';
export const STATISTICS_NAME_PAGE_SIZE = 20;
export const STATISTICS_MAX_NAME_PAGE = 10_000;

export interface StatisticsFilter {
  range?: { from: string; to: string };
  /** Omitted for all areas, null for devices without a recorded district. */
  districtId?: string | null;
  page: number;
}
export interface EquipmentStatisticsGroup {
  districtId: string | null;
  status: EquipmentStatus;
  kind: DeviceKind;
  count: number;
}
export interface EquipmentStatistics {
  checkedAt: string;
  /** Period-wide counts; the district filter drills into the name table. */
  groups: EquipmentStatisticsGroup[];
  names: {
    items: { name: string; count: number }[];
    total: number;
    page: number;
    pageSize: number;
  };
}

export interface StatisticsResponse extends EquipmentStatistics {
  period: StatisticsPeriod;
  /** The selected district ID, the unassigned sentinel, or null for all areas. */
  district: string | null;
}

export const IMAGE_LOCATIONS = ['r2', 'd1', 'imgbb', 'demo', 'unknown'] as const;
export type ImageLocation = (typeof IMAGE_LOCATIONS)[number];
export interface ImageInventoryGroup {
  location: ImageLocation;
  purpose: Upload['kind'];
  count: number;
  /** Original binary bytes, not D1 row/disk bytes or provider billing usage. */
  bytes: number;
}
export interface WorkspaceInventory {
  equipment: number;
  organizations: number;
  staff: number;
  activeStaff: number;
  sessions: number;
  spareParts: number;
  eventsLast24h: number;
  images: ImageInventoryGroup[];
}
export type ReadHealth =
  | { state: 'ok' | 'error'; elapsedMs: number }
  | { state: 'not-configured'; elapsedMs: null };
export type R2Usage = { cached: boolean } & (
  | { state: 'ok' | 'partial'; count: number; bytes: number; checkedAt: string }
  | { state: 'error'; count: null; bytes: null; checkedAt: string }
  | { state: 'not-configured'; count: null; bytes: null; checkedAt: null }
);

/** Account-wide R2 Standard free storage reference, not a bucket quota. */
export const R2_STANDARD_FREE_BYTES = 10_000_000_000;
export const R2_USAGE_CACHE_SECONDS = 60;
export interface SystemHealth {
  checkedAt: string;
  runtime: 'cloudflare' | 'demo' | 'server';
  database: ReadHealth;
  cache: ReadHealth;
  r2: R2Usage;
  imgbbConfigured: boolean;
  telegramConfigured: boolean;
  inventory: WorkspaceInventory | null;
}
