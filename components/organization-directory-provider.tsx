'use client';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { OrganizationChoice, OrganizationDirectory, ServiceDistrict } from '@/lib/types';
import {
  EMPTY_ORGANIZATION_DIRECTORY,
  indexOrganizationDirectory,
} from '@/lib/organization-directory';
import { toCyrillic } from '@/lib/i18n';
import { useI18n } from './providers';

type DirectoryContextValue = ReturnType<typeof indexOrganizationDirectory> & {
  districts: ServiceDistrict[];
  remember: (organization: OrganizationChoice) => void;
};
const DirectoryContext = createContext<DirectoryContextValue>({
  ...indexOrganizationDirectory(EMPTY_ORGANIZATION_DIRECTORY),
  districts: [],
  remember: () => {},
});
export const useOrganizationDirectory = () => useContext(DirectoryContext);

export function useDistrictName(districtId?: string | null) {
  const { districtNames } = useOrganizationDirectory();
  const { locale } = useI18n();
  const name = districtId ? districtNames.get(districtId) : undefined;
  return name && locale === 'cyrl' ? toCyrillic(name) : name;
}

/** A startup snapshot plus successful local saves. No bootstrap refresh or
 * opening, filtering or validating a picker can reload the directory. */
export function OrganizationDirectoryProvider({
  initial,
  children,
}: {
  initial: OrganizationDirectory;
  children: ReactNode;
}) {
  const [saved, setSaved] = useState(initial.saved);
  const remember = useCallback((organization: OrganizationChoice) => {
    setSaved((current) => {
      const previous = current.find((item) => item.id === organization.id);
      if (!previous) return [...current, organization];
      if (previous.name === organization.name && previous.districtId === organization.districtId)
        return current;
      return current.map((item) => (item.id === organization.id ? organization : item));
    });
  }, []);
  const value = useMemo(
    () => ({
      ...indexOrganizationDirectory({ ...initial, saved }),
      districts: initial.districts,
      remember,
    }),
    [initial, saved, remember],
  );
  return <DirectoryContext.Provider value={value}>{children}</DirectoryContext.Provider>;
}
