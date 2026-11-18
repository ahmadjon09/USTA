import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Maximize, Minus, Plus, X } from 'lucide-react';
import type { Copy } from './copy';
import { IconButton } from './ui';

export interface ViewerPhoto {
  src: string;
  crossOrigin?: 'use-credentials';
  label: string;
  sample?: boolean;
}
interface Gallery {
  photos: ViewerPhoto[];
  index: number;
  opener: HTMLButtonElement;
  entry: string;
}
const OpenPhoto = createContext<
  (photos: ViewerPhoto[], index: number, opener: HTMLButtonElement) => void
>(() => {});
export const useImageViewer = () => useContext(OpenPhoto);
let entrySequence = 0;
const pageEntryId = Date.now().toString(36);

export function ImageViewerProvider({ children, t }: { children: ReactNode; t: Copy }) {
  const [gallery, setGallery] = useState<Gallery | null>(null);
  const last = useRef<Gallery | null>(null);
  const closing = useRef(false);
  const open = useCallback((photos: ViewerPhoto[], index: number, opener: HTMLButtonElement) => {
    const selection = { photos, index, opener, entry: `${pageEntryId}-${++entrySequence}` };
    // The URL stays shareable and no private image URL is stored in history.
    // A phone/browser Back dismisses the photo before the underlying drawer.
    try {
      history.pushState({ ...history.state, topicsPhoto: selection.entry }, '');
    } catch {
      /* The close button still works if an embedded browser disables history. */
    }
    last.current = selection;
    setGallery(selection);
  }, []);
  useEffect(() => {
    const popped = () => {
      closing.current = false;
      const selection = last.current;
      setGallery(
        selection && selection.opener.isConnected && history.state?.topicsPhoto === selection.entry
          ? selection
          : null,
      );
    };
    window.addEventListener('popstate', popped);
    return () => window.removeEventListener('popstate', popped);
  }, []);
  const close = () => {
    if (gallery && history.state?.topicsPhoto === gallery.entry) {
      if (!closing.current) history.back();
      closing.current = true;
    } else setGallery(null);
  };
  return (
    <OpenPhoto.Provider value={open}>
      {children}
      {gallery &&
        createPortal(
          <ImageViewer key={gallery.entry} gallery={gallery} t={t} close={close} />,
          document.body,
        )}
    </OpenPhoto.Provider>
  );
}

interface Point {
  x: number;
  y: number;
}
interface Pose extends Point {
  scale: number;
}
const FIT: Pose = { x: 0, y: 0, scale: 1 };
const MAX_ZOOM = 5;
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function ImageViewer({ gallery, t, close }: { gallery: Gallery; t: Copy; close: () => void }) {
  const [index, setIndex] = useState(gallery.index);
  const [pose, setPose] = useState(FIT);
  const [dragging, setDragging] = useState(false);
  const [load, setLoad] = useState<'loading' | 'ready' | 'error'>('loading');
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const photo = gallery.photos[index];
  const multiple = gallery.photos.length > 1;

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    closeButton.current?.focus();
    return () => {
      modal.close();
      if (gallery.opener.isConnected) gallery.opener.focus({ preventScroll: true });
    };
  }, [gallery.opener]);

  const constrain = useCallback((next: Pose): Pose => {
    if (!stage.current || !image.current || next.scale === 1) return FIT;
    const maxX = Math.max(
      0,
      (image.current.clientWidth * next.scale - stage.current.clientWidth) / 2,
    );
    const maxY = Math.max(
      0,
      (image.current.clientHeight * next.scale - stage.current.clientHeight) / 2,
    );
    return { scale: next.scale, x: clamp(next.x, -maxX, maxX), y: clamp(next.y, -maxY, maxY) };
  }, []);
  const zoom = useCallback(
    (factor: number, pivot?: Point, end = pivot) => {
      if (load !== 'ready' || !stage.current) return;
      const { left, top, width, height } = stage.current.getBoundingClientRect();
      const center = { x: left + width / 2, y: top + height / 2 };
      const start = pivot ?? center;
      const dest = end ?? center;
      setPose((current) => {
        const scale = clamp(current.scale * factor, 1, MAX_ZOOM);
        const ratio = scale / current.scale;
        return constrain({
          scale,
          x: dest.x - center.x - (start.x - center.x - current.x) * ratio,
          y: dest.y - center.y - (start.y - center.y - current.y) * ratio,
        });
      });
    },
    [constrain, load],
  );
  const pan = (dx: number, dy: number) =>
    setPose((current) =>
      current.scale > 1 ? constrain({ ...current, x: current.x + dx, y: current.y + dy }) : current,
    );

  useEffect(() => {
    const node = stage.current!;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      if (event.deltaY)
        zoom(event.deltaY < 0 ? 1.22 : 1 / 1.22, { x: event.clientX, y: event.clientY });
    };
    node.addEventListener('wheel', wheel, { passive: false });
    const resize = new ResizeObserver(() => setPose(constrain));
    resize.observe(node);
    return () => {
      resize.disconnect();
      node.removeEventListener('wheel', wheel);
    };
  }, [constrain, zoom]);

  function turn(step: number) {
    if (!multiple) return;
    pointers.current.clear();
    setDragging(false);
    setLoad('loading');
    setPose(FIT);
    setIndex((value) => (value + step + gallery.photos.length) % gallery.photos.length);
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const active = pointers.current;
    const old = active.get(event.pointerId);
    if (!old) return;
    const next = { x: event.clientX, y: event.clientY };
    const other = [...active.entries()].find(([id]) => id !== event.pointerId)?.[1];
    active.set(event.pointerId, next);
    if (other) {
      const before = distance(other, old);
      if (before > 0)
        zoom(distance(other, next) / before, midpoint(other, old), midpoint(other, next));
    } else pan(next.x - old.x, next.y - old.y);
  }
  function endGesture(event: PointerEvent<HTMLDivElement>) {
    pointers.current.delete(event.pointerId);
    if (!pointers.current.size) setDragging(false);
  }

  return (
    <dialog
      className="image-viewer"
      ref={dialog}
      aria-label={t('photoViewer')}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onKeyDown={(event) => {
        if (event.altKey || event.metaKey || event.ctrlKey) return;
        const key = event.key;
        if (key === '+' || key === '=') zoom(1.4);
        else if (key === '-') zoom(1 / 1.4);
        else if (key === '0') setPose(FIT);
        else if (key === 'ArrowLeft') pose.scale === 1 ? turn(-1) : pan(64, 0);
        else if (key === 'ArrowRight') pose.scale === 1 ? turn(1) : pan(-64, 0);
        else if (key === 'ArrowUp' && pose.scale > 1) pan(0, 64);
        else if (key === 'ArrowDown' && pose.scale > 1) pan(0, -64);
        else return;
        event.preventDefault();
      }}
    >
      <header className="viewer-header">
        <p aria-live="polite" title={photo.label}>
          {photo.label}
        </p>
        <button
          ref={closeButton}
          className="icon-action"
          type="button"
          aria-label={t('close')}
          title={t('close')}
          onClick={close}
        >
          <X size={24} aria-hidden="true" />
        </button>
      </header>
      <div
        className="viewer-stage"
        ref={stage}
        data-zoomed={pose.scale > 1}
        data-dragging={dragging}
        onPointerDown={(event) => {
          if (event.button !== 0 || load !== 'ready' || pointers.current.size >= 2) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
          setDragging(true);
        }}
        onPointerMove={move}
        onPointerUp={endGesture}
        onPointerCancel={endGesture}
        onLostPointerCapture={endGesture}
        onDoubleClick={(event) => {
          if (pose.scale > 1) setPose(FIT);
          else zoom(2.5, { x: event.clientX, y: event.clientY });
        }}
      >
        {load === 'error' ? (
          <p role="status">{t('photoLoadError')}</p>
        ) : (
          <img
            key={index}
            ref={image}
            src={photo.src}
            alt={photo.label}
            crossOrigin={photo.crossOrigin}
            referrerPolicy="no-referrer"
            draggable={false}
            decoding="async"
            onLoad={() => setLoad('ready')}
            onError={() => setLoad('error')}
            style={{ transform: `translate3d(${pose.x}px, ${pose.y}px, 0) scale(${pose.scale})` }}
          />
        )}
        {load === 'loading' && (
          <p className="viewer-loading" role="status">
            {t('loading')}
          </p>
        )}
      </div>
      <footer className="viewer-toolbar">
        {multiple && (
          <IconButton description={t('previousPhoto')} onClick={() => turn(-1)}>
            <ChevronLeft aria-hidden="true" size={22} />
          </IconButton>
        )}
        <IconButton
          description={t('zoomOut')}
          disabled={load !== 'ready' || pose.scale === 1}
          onClick={() => zoom(1 / 1.4)}
        >
          <Minus aria-hidden="true" size={22} />
        </IconButton>
        <span className="viewer-scale">{Math.round(pose.scale * 100)}%</span>
        <IconButton
          description={t('zoomIn')}
          disabled={load !== 'ready' || pose.scale === MAX_ZOOM}
          onClick={() => zoom(1.4)}
        >
          <Plus aria-hidden="true" size={22} />
        </IconButton>
        <IconButton
          description={t('fitPhoto')}
          disabled={load !== 'ready' || pose.scale === 1}
          onClick={() => setPose(FIT)}
        >
          <Maximize aria-hidden="true" size={20} />
        </IconButton>
        {multiple && (
          <IconButton description={t('nextPhoto')} onClick={() => turn(1)}>
            <ChevronRight aria-hidden="true" size={22} />
          </IconButton>
        )}
        {multiple && (
          <p className="viewer-counter">
            {index + 1} / {gallery.photos.length}
          </p>
        )}
      </footer>
    </dialog>
  );
}
