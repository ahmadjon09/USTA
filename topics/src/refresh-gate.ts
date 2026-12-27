/** Avtomatik yangilash oralig‘i: fokus, ko‘rinish va taymer bir vaqtda ishlasa, bir martadan ko‘p so‘rov yubormaydi. */
export const AUTO_REFRESH_GAP_MS = 15_000;

/** Yangilash kerakmi: oxirgi yangilanishdan beri yetarlicha vaqt o‘tganini tekshiradi. */
export function shouldAutoRefresh(lastRefreshAt: number, now: number, gap = AUTO_REFRESH_GAP_MS) {
  return now - lastRefreshAt >= gap;
}
