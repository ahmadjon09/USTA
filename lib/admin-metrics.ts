import type { DeviceKind, EquipmentStatus } from './types';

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
