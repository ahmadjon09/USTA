import { useMemo, useSyncExternalStore } from 'react';
import {
  TOPICS_DISTRICT,
  TOPICS_ALL_ORGANIZATIONS,
  TOPICS_NO_ORGANIZATION,
  TOPICS_PATH,
  TOPICS_UNASSIGNED,
  TOPICS_UUID,
} from '@/lib/topics';

export interface TopicRoute {
  district?: string;
  organization?: string;
  device?: string;
  /** Workspace-wide Shartnoma berildi list. */
  contracts?: boolean;
}

export function readRoute(search: string): TopicRoute {
  const params = new URLSearchParams(search);
  const contracts = params.get('contracts') === 'issued';
  const rawDistrict = params.get('district');
  const district =
    rawDistrict === TOPICS_UNASSIGNED ||
    (rawDistrict && rawDistrict.length <= 64 && TOPICS_DISTRICT.test(rawDistrict))
      ? rawDistrict
      : undefined;
  // The workspace-wide list has no district. A device opened from that list
  // keeps the contracts flag alongside its normal district/organization route.
  if (!contracts && !district) return {};
  let organization: string | undefined;
  if (district) {
    const rawOrganization = params.get('organization');
    if (
      !(
        rawOrganization === TOPICS_NO_ORGANIZATION ||
        rawOrganization === TOPICS_ALL_ORGANIZATIONS ||
        (rawOrganization && TOPICS_UUID.test(rawOrganization))
      )
    )
      return { ...(contracts ? { contracts: true } : {}), district };
    organization = rawOrganization ?? undefined;
  }
  const rawDevice = params.get('device');
  const device = rawDevice && TOPICS_UUID.test(rawDevice) ? rawDevice : undefined;
  return {
    ...(contracts ? { contracts: true } : {}),
    ...(district ? { district } : {}),
    ...(organization ? { organization } : {}),
    ...(device ? { device } : {}),
  };
}

export function routeUrl(route: TopicRoute) {
  const query = new URLSearchParams();
  if (route.contracts) query.set('contracts', 'issued');
  if (route.district) {
    query.set('district', route.district);
    if (route.organization) {
      query.set('organization', route.organization);
      if (route.device) query.set('device', route.device);
    }
  } else if (route.contracts && route.device) {
    query.set('device', route.device);
  }
  return TOPICS_PATH + (query.size ? '?' + query : '');
}

export function parentRoute(route: TopicRoute): TopicRoute {
  if (route.device && route.contracts) return { contracts: true };
  if (route.contracts) return {};
  if (route.device) return { district: route.district, organization: route.organization };
  if (route.organization) return { district: route.district };
  return {};
}

const changed = 'topics-route';
const listen = (listener: () => void) => {
  window.addEventListener('popstate', listener);
  window.addEventListener(changed, listener);
  return () => {
    window.removeEventListener('popstate', listener);
    window.removeEventListener(changed, listener);
  };
};
const currentSearch = () => location.search;
export function useRoute() {
  const search = useSyncExternalStore(listen, currentSearch);
  return useMemo(() => readRoute(search), [search]);
}
const currentUrl = () => location.pathname + location.search;

/** Deep links get real ancestor entries once. Reload and Forward preserve the
 * stack, so the phone Back button closes a device before leaving the feed. */
export function initializeHistory() {
  const route = readRoute(location.search);
  try {
    if (history.state?.topics === true) {
      // Photo history entries refer to tab-memory galleries. After a full
      // reload (or account switch), go back to the same URL without that entry.
      if (history.state.topicsPhoto) history.back();
      return;
    }
    history.replaceState({ topics: true }, '', TOPICS_PATH);
    if (route.contracts) {
      // Keep the contract list as the ancestor of a device opened from it.
      if (route.district) write({ contracts: true, district: route.district });
      if (route.organization)
        write({
          contracts: true,
          district: route.district!,
          organization: route.organization,
        });
      write(route);
    } else {
      if (route.district) write({ district: route.district });
      if (route.organization)
        write({ district: route.district!, organization: route.organization });
      if (route.device) write(route);
    }
    window.dispatchEvent(new Event(changed));
  } catch {
    /* Embedded browsers can disable History; see navigateTopic. */
  }
}

function write(next: TopicRoute, replace = false) {
  history[replace ? 'replaceState' : 'pushState'](
    { topics: true, from: replace ? (history.state?.from ?? null) : currentUrl() },
    '',
    routeUrl(next),
  );
}

export function navigateTopic(next: TopicRoute, replace = false) {
  const url = routeUrl(next);
  if (url === currentUrl()) return;
  try {
    write(next, replace);
    window.dispatchEvent(new Event(changed));
  } catch {
    replace ? location.replace(url) : location.assign(url);
  }
}

export function openDevice(
  route: Required<Omit<TopicRoute, 'contracts'>> & Pick<TopicRoute, 'contracts'>,
) {
  const current = readRoute(location.search);
  if (route.contracts) {
    // Do not replace the contract list with intermediate district pages.
    navigateTopic(route);
    return;
  }
  if (current.district !== route.district) navigateTopic({ district: route.district });
  if (current.district !== route.district || current.organization !== route.organization)
    navigateTopic({ district: route.district, organization: route.organization });
  navigateTopic(route);
}

export function goParent() {
  const parent = parentRoute(readRoute(location.search));
  if (history.state?.topics && history.state.from === routeUrl(parent)) history.back();
  else navigateTopic(parent, true);
}
