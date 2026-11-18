import { describe, expect, it } from 'vitest';
import { safeLoginDestination } from '@/lib/return-to';
import { parentRoute, readRoute, routeUrl } from '../topics/src/location';

const org = '57bd0e6a-5543-4f28-a89d-20833d50401d';
const device = '47bd0e6a-5543-4f28-a89d-20833d50401d';
const deepLink = `/topics/?district=chust-tumani&organization=${org}&device=${device}`;

describe('topics deep links', () => {
  it('preserves every validated level and identifies its logical parent', () => {
    const route = readRoute(new URL(deepLink, 'https://xolt.uz').search);
    expect(route).toEqual({ district: 'chust-tumani', organization: org, device });
    expect(routeUrl(route)).toBe(deepLink);
    expect(parentRoute(route)).toEqual({ district: 'chust-tumani', organization: org });
    expect(parentRoute(parentRoute(route))).toEqual({ district: 'chust-tumani' });
    expect(parentRoute(parentRoute(parentRoute(route)))).toEqual({});
  });
  it('drops orphaned or invalid child IDs before fetching', () => {
    expect(readRoute(`?organization=${org}&device=${device}`)).toEqual({});
    expect(readRoute(`?district=_unassigned&organization=invalid&device=${device}`)).toEqual({
      district: '_unassigned',
    });
    expect(readRoute('?district=_unassigned&organization=_no_org&device=bad')).toEqual({
      district: '_unassigned',
      organization: '_no_org',
    });
  });
  it('supports returning to the feed after login but rejects external redirects', () => {
    expect(safeLoginDestination(deepLink)).toBe(deepLink);
    expect(safeLoginDestination('/q/example?q=x')).toBe('/q/example?q=x');
    for (const url of [
      '/login',
      '//evil.example/a',
      '/\\evil.example',
      'https://evil.example',
      '/%2fevil.example',
      '/local/..//evil.example',
      '/\n/evil.example',
    ])
      expect(safeLoginDestination(url)).toBe('/');
  });
  it('allows only the dedicated feed page as an absolute login return', () => {
    expect(safeLoginDestination('https://tel.xolt.uz' + deepLink)).toBe(
      'https://tel.xolt.uz' + deepLink,
    );
    for (const url of [
      'https://tel.xolt.uz/',
      'https://tel.xolt.uz/login',
      'https://tel.xolt.uz/topics/../elsewhere',
      'https://tel.xolt.uz/topics/%2e%2e/elsewhere',
      'https://tel.xolt.uz.evil.example/topics/',
      'https://tel.xolt.uz@evil.example/topics/',
      'https://tel.xolt.uz:444/topics/',
      'http://tel.xolt.uz/topics/',
      '//tel.xolt.uz/topics/',
    ])
      expect(safeLoginDestination(url)).toBe('/');
  });
});
