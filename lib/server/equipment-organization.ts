import type { Equipment, EquipmentUpdate } from '@/lib/types';
import { assert } from './errors';

/** Missing fields from older edit/status clients must not clear a district. */
export function updatedOrganization(current: Equipment, input: EquipmentUpdate) {
  if (input.organizationName === undefined && input.organizationDistrictId === undefined)
    return null;
  const name = input.organizationName ?? current.organizationName;
  const districtId =
    input.organizationDistrictId !== undefined
      ? input.organizationDistrictId
      : name.trim()
        ? current.organizationDistrictId
        : null;
  return { name, districtId };
}

export function assertOrganizationName(name: string, districtId?: string | null) {
  assert(!districtId || name.trim(), 400, 'Muassasa nomini kiriting', 'INSTITUTION_NAME_REQUIRED');
}
