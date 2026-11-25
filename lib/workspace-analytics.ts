import type { DeviceKind, Equipment, OrganizationDirectory } from './types';
import { toCyrillic } from './i18n';
import { normalizeOrganizationName, OTHER_DISTRICT } from './organization-directory';

export type AnalyticsBucket = { name: string; count: number };

export type BreakdownAnalysis = {
  total: number;
  topDistricts: AnalyticsBucket[];
  topOrganizations: AnalyticsBucket[];
  topKinds: AnalyticsBucket[];
  topIssues: AnalyticsBucket[];
  samples: {
    name: string;
    issue: string;
    district: string;
    organization: string;
    status: string;
    createdAt: string;
  }[];
};

const kindLabels: Record<DeviceKind, string> = {
  phone: 'Telefon',
  laptop: 'Noutbuk',
  printer: 'Printer',
  monitor: 'Monitor',
  appliance: 'Maishiy texnika',
  other: 'Boshqa qurilma',
};

/** Spoken-problem categories, matched in both Uzbek Latin and Cyrillic. */
const issueCategories: { label: string; words: string[] }[] = [
  { label: 'Ekran / displey', words: ['ekran', 'displey', 'ekrani', 'экран', 'дисплей'] },
  {
    label: 'Elektr ta’minoti / zaryad',
    words: ['zaryad', 'batareya', 'quvvat', 'заряд', 'батарея'],
  },
  { label: 'Kabel / ulagich', words: ['kabel', 'ulagich', 'розетка', 'кабель', 'шнур'] },
  { label: 'Suv / namlik', words: ['suv', 'namlik', 'ho‘l', 'вода', 'намлик'] },
  { label: 'Tugma / boshqaruv', words: ['tugma', 'knopka', 'босilmaya', 'тугма', 'кнопка'] },
  { label: 'Datchik / sensor', words: ['datchik', 'sensor', 'датчик', 'сенсор'] },
  { label: 'Bosma / qog‘oz mexanizmi', words: ['printer', 'toner', 'qog‘oz', 'принтер', 'тонер'] },
  { label: 'Plata / mikrosxema', words: ['plata', 'mikrosxema', 'chip', 'плата', 'чип'] },
  { label: 'Ovoz / dinamik', words: ['ovoz', 'dinamik', 'микрофон', 'динамик', 'звук'] },
  { label: 'Dasturiy nosozlik', words: ['dastur', 'tizim', 'programma', 'программа', 'система'] },
];

function increment(map: Map<string, number>, key: string) {
  map.set(key, (map.get(key) ?? 0) + 1);
}

function buckets(map: Map<string, number>, limit = 5): AnalyticsBucket[] {
  return [...map.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'uz'))
    .slice(0, limit);
}

/** Pure read-only analysis used by the workshop AI tools and their tests. */
export function analyzeBreakdowns(
  items: Equipment[],
  directory: OrganizationDirectory,
): BreakdownAnalysis {
  const districts = new Map<string, number>();
  const organizations = new Map<string, number>();
  const kinds = new Map<string, number>();
  const issues = new Map<string, number>();

  const districtNames = new Map(
    directory.districts.map((district) => [district.id, district.name]),
  );
  const organizationNames = new Map(
    [...directory.saved, ...directory.institutions].map((item) => [
      normalizeOrganizationName(item.name),
      item.name,
    ]),
  );

  const districtLabel = (id: string | null | undefined) =>
    !id
      ? 'Tumansiz'
      : id === OTHER_DISTRICT
        ? 'Boshqa hudud / tumansiz'
        : (districtNames.get(id) ?? 'Noma’lum tuman');

  for (const item of items) {
    const districtName = districtLabel(item.organizationDistrictId);
    increment(districts, districtName);

    const organizationKey = normalizeOrganizationName(item.organizationName);
    if (organizationKey)
      increment(
        organizations,
        organizationNames.get(organizationKey) ?? item.organizationName.trim(),
      );

    increment(kinds, kindLabels[item.kind] ?? kindLabels.other);

    const rawIssue = item.issue.trim();
    const issueText = `${rawIssue} ${toCyrillic(rawIssue)}`.toLowerCase();
    const matched = issueCategories.find((category) =>
      category.words.some((word) => issueText.includes(word.toLowerCase())),
    );
    increment(issues, matched?.label ?? 'Boshqa nosozlik');
  }

  return {
    total: items.length,
    topDistricts: buckets(districts),
    topOrganizations: buckets(organizations),
    topKinds: buckets(kinds),
    topIssues: buckets(issues),
    samples: items.slice(0, 5).map((item) => ({
      name: item.name,
      issue: item.issue.trim(),
      district: districtLabel(item.organizationDistrictId),
      organization: item.organizationName.trim(),
      status: item.status,
      createdAt: item.createdAt,
    })),
  };
}
