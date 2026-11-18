import { normalizeCatalogText } from './equipment-catalog';

/** CSV repair outcome, deliberately separate from order stage / handover. */
export const EQUIPMENT_CONDITIONS = ['tuzatildi', 'tuzalmadi', 'yaroqsiz'] as const;
export type EquipmentCondition = (typeof EQUIPMENT_CONDITIONS)[number];
export type ConditionReview = 'missing-evidence' | 'unknown-status' | 'conflicting-evidence';
export interface ConditionResult {
  condition: EquipmentCondition;
  conditionSource: 'status' | 'notes' | 'default';
  conditionReview: ConditionReview | null;
}

const statusAliases: Record<EquipmentCondition, string[]> = {
  tuzatildi: [
    'tuzatildi',
    'ta’mirlandi',
    'ta’mir qilindi',
    'tiklandi',
    'fixed',
    'repaired',
    'fixed successfully',
    'successfully repaired',
    'repaired successfully',
    'repair completed successfully',
    'repair successful',
    'ready',
    'отремонтирован',
    'отремонтировано',
    'отремонтирована',
    'исправлено',
    'исправен',
    'починили',
    'ремонт выполнен',
  ],
  tuzalmadi: [
    'tuzalmadi',
    'tuzatilmadi',
    'ta’mirlanmadi',
    'ta’mirlanmoqda',
    'kutilmoqda',
    'not fixed',
    'not repaired',
    'not yet repaired',
    'awaiting repair',
    'not working',
    'failed',
    'unrepaired',
    'repair failed',
    'repairing',
    'pending',
    'repair pending',
    'in progress',
    'не отремонтирован',
    'не отремонтировано',
    'не исправлено',
    'ремонт не удался',
    'неисправен',
    'в ремонте',
    'в процессе ремонта',
  ],
  yaroqsiz: [
    'yaroqsiz',
    'ta’mirlashga yaroqsiz',
    'hisobdan chiqarildi',
    'unserviceable',
    'scrap',
    'scrapped',
    'beyond repair',
    'irreparable',
    'unrepairable',
    'cannot be repaired',
    'cannot be fixed',
    'written off',
    'непригоден',
    'непригодно',
    'не подлежит ремонту',
    'неремонтопригоден',
    'списан',
    'списано',
    'подлежит списанию',
  ],
};
const statusValues = new Map(
  EQUIPMENT_CONDITIONS.flatMap((condition) =>
    statusAliases[condition].map((alias) => [normalizeCatalogText(alias), condition] as const),
  ),
);
const handoverOnly = new Set(['returned', 'handed over', 'topshirildi', 'vozvrashchen', 'vidan']);

export function explicitEquipmentCondition(value: string) {
  return statusValues.get(normalizeCatalogText(value));
}

const phrases = (...patterns: string[]) => new RegExp(`\\b(?:${patterns.join('|')})\\b`, 'g');

// Mask negated or hypothetical evidence before inspecting positive phrases.
const qualified = phrases(
  '(?:not|never|possibly|potentially|maybe) (?:unserviceable|irreparable|unrepairable|beyond (?:economical )?repair|scrapped|written off)',
  '(?:not (?:slated |approved )?for|no need to|may be|consider for|proposed for|pending approval for) (?:scrap|scrapped|scrapping)',
  '(?:scrap|scrapping) (?:decision |approval )?pending',
  '(?:can be|could be|may be|might be|should be|will be|to be|needs? to be|if) (?:successfully )?(?:fixed|repaired|scrapped)',
  String.raw`(?:unsure|unclear|not sure) (?:if|whether) (?:\w+ ){0,3}(?:fixed|repaired)`,
  'ne podlejit spisaniyu|yaroqsiz emas|tuzatilishi kerak|tamirlanishi kerak',
);

const notePatterns: [EquipmentCondition, RegExp][] = [
  [
    'yaroqsiz',
    phrases(
      'yaroqsiz|hisobdan chiqarildi|tiklab bolmaydi|tamirlash imkonsiz',
      'beyond (?:economical )?repair|irreparable|unrepairable|scrapped|marked (?:as |for )scrap|written off',
      '(?:unserviceable|(?:cannot|can not|cant) be (?:repaired|fixed))(?! (?:yet|now|today|currently|here|by|without|until|due to|unless|at (?:the moment|this time)|for now)\\b)',
      'ne podlejit remontu|neremontoprigod(?:en|na|no)|neprigod(?:en|na|no)|spisan[oa]?|podlejit spisaniyu',
    ),
  ],
  [
    'tuzalmadi',
    phrases(
      'tuzalmadi|tuzatilmadi|tuzatilmagan|tamirlanmadi|tamirlanmagan|tamirlanmoqda|tuzatib bolmadi|tamirlab bolmadi|ishlamayapti|(?:ehtiyot )?qism kutilmoqda',
      '(?:not|never) (?:(?:yet|fully|successfully|currently|actually|completely|been) )*(?:fixed|repaired|restored|working)',
      '(?:cannot|can not|cant|could not|couldnt|failed to) (?:be )?(?:fix(?:ed)?|repair(?:ed)?)',
      'unsuccessfully repaired|repair (?:failed|pending|unsuccessful|in progress)|unrepaired|awaiting (?:repair|(?:spare )?parts)|(?:stopped working|broke) again',
      'ne ?(?:otremontirovan[oa]?|ispravlen[oa]?|vosstanovlen[oa]?)|remont ne (?:udalsya|vipolnen)|v (?:protsesse )?remonte|ojidaet (?:remonta|zapchastey)',
    ),
  ],
  [
    'tuzatildi',
    phrases(
      'tuzatildi|tamirlandi|tamir qilindi|ishga tushirildi|ishlayapti',
      'fixed|repaired|repair (?:completed successfully|successful)|tested ok|now works|working after repair|restored to working order',
      'otremontirovan[oa]?|ispravlen[oa]?|pochinen[oa]?|pochinili|remont (?:vipolnen|uspeshno zavershen|uspeshno zavershyon)|rabotosposobnost vosstanovlena',
    ),
  ],
];

function readNote(note: string, results: Set<EquipmentCondition>) {
  const direct = explicitEquipmentCondition(note);
  if (direct) {
    results.add(direct);
    return;
  }
  // If a single note explicitly distinguishes old and current outcomes, use
  // its current clause. Don't guess chronology across separate fields/logs.
  const clauses = note.split(
    /[,;.\n]\s*(?=(?:now|currently|сейчас|теперь|hozir|ҳозир|endi|энди)\s)/iu,
  );
  const current = normalizeCatalogText(clauses[clauses.length - 1]).split(
    / (?=(?:but now|no seychas|lekin hozir) )/,
  );
  let remaining = current[current.length - 1].replace(qualified, ' ');
  for (const [condition, pattern] of notePatterns) {
    remaining = remaining.replace(pattern, () => {
      results.add(condition);
      return ' ';
    });
  }
}

export function classifyEquipmentCondition(
  statuses: readonly string[],
  notes: readonly string[],
): ConditionResult {
  const fromStatus = new Set<EquipmentCondition>();
  const fromNotes = new Set<EquipmentCondition>();
  let unknownStatus = false;
  for (const status of statuses) {
    if (!status.trim()) continue;
    const key = normalizeCatalogText(status);
    const direct = statusValues.get(key);
    if (direct) fromStatus.add(direct);
    else if (!handoverOnly.has(key)) unknownStatus = true;
  }
  for (const note of notes) if (note.trim()) readNote(note, fromNotes);
  const evidence = new Set([...fromStatus, ...fromNotes]);
  if (fromStatus.size > 1 || (evidence.has('tuzatildi') && evidence.size > 1)) {
    return {
      condition: 'tuzalmadi',
      conditionSource: 'default',
      conditionReview: 'conflicting-evidence',
    };
  }
  // A failed attempt is compatible with an explicit beyond-repair verdict.
  const condition = evidence.has('yaroqsiz')
    ? 'yaroqsiz'
    : evidence.has('tuzatildi')
      ? 'tuzatildi'
      : evidence.has('tuzalmadi')
        ? 'tuzalmadi'
        : undefined;
  if (!condition) {
    return {
      condition: 'tuzalmadi',
      conditionSource: 'default',
      conditionReview: unknownStatus ? 'unknown-status' : 'missing-evidence',
    };
  }
  return {
    condition,
    conditionSource: fromStatus.has(condition) ? 'status' : 'notes',
    conditionReview: unknownStatus ? 'unknown-status' : null,
  };
}
