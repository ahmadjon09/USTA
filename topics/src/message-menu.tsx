import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

export interface MenuAction {
  label: string;
  onSelect: () => void;
}

const ITEM_HEIGHT = 44;
const MENU_WIDTH = 240;

/** Menyu ekrandan chiqib ketmasligi uchun koordinatalarni chegaralaydi. */
export function menuPosition(
  x: number,
  y: number,
  count: number,
  viewport: { width: number; height: number },
) {
  const left = Math.max(8, Math.min(x, viewport.width - MENU_WIDTH - 8));
  const top = Math.max(8, Math.min(y, viewport.height - count * ITEM_HEIGHT - 16));
  return { left, top };
}

/** Xabar amallari menyusi: sichqonchaning o‘ng tugmasi yoki uzoq bosish bilan ochiladi. */
export function MessageMenu({
  x,
  y,
  label,
  actions,
  onClose,
}: {
  x: number;
  y: number;
  label: string;
  actions: MenuAction[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const outside = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) close.current();
    };
    const keys = (event: KeyboardEvent) => {
      const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
      const at = items.indexOf(document.activeElement as HTMLButtonElement);
      if (event.key === 'Escape') {
        event.preventDefault();
        close.current();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        items[(at + step + items.length) % items.length]?.focus();
      }
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', keys);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', keys);
    };
  }, []);

  const { left, top } = menuPosition(x, y, actions.length, {
    width: window.innerWidth,
    height: window.innerHeight,
  });

  return createPortal(
    <div
      ref={ref}
      className="message-menu"
      role="menu"
      aria-label={label}
      style={{ left, top, width: MENU_WIDTH }}
    >
      {actions.map((action) => (
        <button
          key={action.label}
          type="button"
          role="menuitem"
          className="message-menu-item"
          onClick={() => {
            close.current();
            action.onSelect();
          }}
        >
          {action.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}
