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
}

export function readRoute(search: string): TopicRoute {
  const params = new URLSearchParams(search);
  const district = params.get('district');
  if (
    !(
      district === TOPICS_UNASSIGNED ||
      (district && district.length <= 64 && TOPICS_DISTRICT.test(district))
    )
  )
    return {};
  const organization = params.get('organization');
  if (
    !(
      organization === TOPICS_NO_ORGANIZATION ||
      organization === TOPICS_ALL_ORGANIZATIONS ||
      (organization && TOPICS_UUID.test(organization))
    )
  )
    return { district };
  const device = params.get('device');
  return device && TOPICS_UUID.test(device)
    ? { district, organization, device }
    : { district, organization };
}

export function routeUrl(route: TopicRoute) {
  const query = new URLSearchParams();
  if (route.district) {
    query.set('district', route.district);
    if (route.organization) {
      query.set('organization', route.organization);
      if (route.device) query.set('device', route.device);
    }
  }
  return TOPICS_PATH + (query.size ? '?' + query : '');
}

export function parentRoute(route: TopicRoute): TopicRoute {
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
    if (route.district) write({ district: route.district });
    if (route.organization) write({ district: route.district, organization: route.organization });
    if (route.device) write(route);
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

export function openDevice(route: Required<TopicRoute>) {
  const current = readRoute(location.search);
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
