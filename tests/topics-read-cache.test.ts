import { afterEach, describe, expect, it } from 'vitest';
import type { TopicMessage } from '@/lib/topics';
import {
  clearTopicsCache,
  confirmScopeRead,
  presentMessage,
  requestStamp,
} from '../topics/src/data';

const message: TopicMessage = {
  id: 'device',
  name: 'EKG',
  serialNumber: '',
  organizationName: 'Klinika',
  organizationId: 'org',
  districtId: 'district',
  version: 2,
  orderNumber: '000001',
  status: 'ready',
  issue: '',
  repairNote: '',
  photoUrl: null,
  receiptUrl: null,
  returnedAt: null,
  createdAt: '2026-11-18T10:00:00.000Z',
  updatedAt: '2026-11-18T10:30:00.000Z',
  unread: true,
};

afterEach(clearTopicsCache);

describe('confirmed organization reads for retained pages', () => {
  it('only reconciles older snapshots within the same reader and scope', () => {
    const archiveStarted = requestStamp();
    const readStarted = requestStamp();
    confirmScopeRead('tenant:reader', 'district', 'org', readStarted, {
      marked: 16,
      through: message.updatedAt,
    });
    expect(presentMessage(message, 'tenant:reader', archiveStarted).unread).toBe(false);
    expect(presentMessage(message, 'tenant:other', archiveStarted).unread).toBe(true);
    expect(
      presentMessage({ ...message, organizationId: 'other' }, 'tenant:reader', archiveStarted)
        .unread,
    ).toBe(true);
    expect(
      presentMessage(
        { ...message, updatedAt: '2026-11-18T11:00:00.000Z' },
        'tenant:reader',
        archiveStarted,
      ).unread,
    ).toBe(true);
    // A new request can see a new version with the same timestamp.
    expect(presentMessage({ ...message, version: 3 }, 'tenant:reader', requestStamp()).unread).toBe(
      true,
    );
    clearTopicsCache();
    expect(presentMessage(message, 'tenant:reader', archiveStarted).unread).toBe(true);
  });
});
