'use client';
import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import type { EquipmentInput } from '@/lib/types';

/** Ovozli yordamchi oqimi: faollashtirish savoli, qabul yoki topshirish. */
export type VoiceFlow = 'activation' | 'intake' | 'handover';

export type VoiceToolEvent = {
  type: 'field_filled';
  field: string;
  value: string | string[] | boolean;
  optionId?: string;
  districtId?: string | null;
  resetOrganization?: boolean;
};

/** Topshirish oynasining ovozli holati (EquipmentDetails checkboxlari). */
export type HandoverVoiceDraft = {
  equipmentId: string;
  repaired: boolean;
  unrepaired: boolean;
  returned: boolean;
  /** "Egasiga topshirildimi?" savoliga javob berildimi (ha/yo'q farqi uchun). */
  returnedAnswered: boolean;
  repairNote: string;
  receiptIds: string[];
  requireHandoverPhoto: boolean;
};

/** Ochilgan forma o'zini shu ko'rinishda ro'yxatdan o'tkazadi. */
export type VoiceTarget = {
  flow: 'intake' | 'handover';
  equipmentId?: string;
  getDraft: () => EquipmentInput | HandoverVoiceDraft;
  applyEvent: (event: VoiceToolEvent) => void;
  /** Oddiy saqlash yo'li; faqat haqiqiy saqlovdan keyin true qaytaradi. */
  confirm: () => Promise<boolean>;
  isUploading: () => boolean;
  districtName: (id: string | null) => string;
};

type VoiceAssistantBridge = {
  targetRef: { current: VoiceTarget | null };
  register: (target: VoiceTarget) => () => void;
};

const VoiceAssistantContext = createContext<VoiceAssistantBridge | null>(null);

/**
 * Global ovozli yordamchi bilan ochilgan forma o'rtasidagi ko'prik. Assistant
 * app darajasida bir marta yashaydi (modal almashsa ham sessiya uzilmaydi),
 * formalar esa getDraft/applyEvent/confirm ni shu yerga ulaydi.
 */
export function VoiceAssistantProvider({ children }: { children: ReactNode }) {
  const targetRef = useRef<VoiceTarget | null>(null);
  const value = useMemo<VoiceAssistantBridge>(
    () => ({
      targetRef,
      register: (target) => {
        targetRef.current = target;
        return () => {
          if (targetRef.current === target) targetRef.current = null;
        };
      },
    }),
    [],
  );
  return <VoiceAssistantContext.Provider value={value}>{children}</VoiceAssistantContext.Provider>;
}

export function useVoiceAssistantBridge() {
  return useContext(VoiceAssistantContext);
}

/**
 * Forma uchun ro'yxatdan o'tish hooki. `create` har renderda yangi holatni
 * qaytaradi; ref orqali doim eng so'nggi qiymatlar o'qiladi.
 */
export function useVoiceTarget(
  active: boolean,
  flow: 'intake' | 'handover',
  equipmentId: string | undefined,
  create: () => Omit<VoiceTarget, 'flow' | 'equipmentId'>,
) {
  const bridge = useVoiceAssistantBridge();
  const createRef = useRef(create);
  createRef.current = create;
  useEffect(() => {
    if (!bridge || !active) return;
    const target: VoiceTarget = {
      flow,
      equipmentId,
      getDraft: () => createRef.current().getDraft(),
      applyEvent: (event) => createRef.current().applyEvent(event),
      confirm: () => createRef.current().confirm(),
      isUploading: () => createRef.current().isUploading(),
      districtName: (id) => createRef.current().districtName(id),
    };
    return bridge.register(target);
  }, [bridge, active, flow, equipmentId]);
}
