"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";

import { X } from "lucide-react";

import { AvatarImage } from "@/components/ui/avatar";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { cn } from "@/lib/utils";

/**
 * Profile photos (DPs), everywhere a person's avatar is drawn.
 *
 * A worker takes their photo live in the phone app; it is stored privately and
 * served by /api/profile/photo/<id>. Rather than every list fetching photo
 * columns, the console reads one map of who has a photo (and under which key)
 * when it opens, and keeps it current from the realtime feed: an update to a
 * `profiles` row carries its new `photo_key`, so a face taken on a phone appears
 * in every open console within a moment, with no reload.
 *
 * An avatar then needs only the person's id. Someone signed in with Google shows
 * that photo until they take a live one. Anyone with neither keeps their initials.
 */

type Photos = Record<string, string>;

const PhotosContext = createContext<Photos>({});

/** While the tab is open, re-read the map this often too, for viewers realtime cannot reach (clients). */
const RELOAD_MS = 5 * 60_000;

export function DpProvider({ children }: { children: React.ReactNode }) {
  const [photos, setPhotos] = useState<Photos>({});

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      fetch("/api/profile/photos", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j: { ok?: boolean; photos?: Photos } | null) => {
          if (!cancelled && j?.ok && j.photos) setPhotos(j.photos);
        })
        .catch(() => undefined);
    void load();

    const supabase = supabaseBrowser();
    const channel = supabase
      .channel("dp-photos")
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "profiles" }, (payload) => {
        const row = payload.new as { id?: string; photo_key?: string | null; avatar_url?: string | null } | null;
        const id = row?.id;
        if (!id) return;
        // A live photo, else the Google one (as the map route decides), else none.
        const key = row.photo_key ?? (row.avatar_url?.startsWith("https://") ? row.avatar_url : undefined);
        setPhotos((prev) => {
          if (prev[id] === key) return prev;
          const next = { ...prev };
          if (key) next[id] = key;
          else delete next[id];
          return next;
        });
      })
      .subscribe();

    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, RELOAD_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      void supabase.removeChannel(channel);
    };
  }, []);

  return <PhotosContext.Provider value={photos}>{children}</PhotosContext.Provider>;
}

function srcFor(photos: Photos, id: string | null | undefined): string | undefined {
  const key = id ? photos[id] : undefined;
  if (!id || !key) return undefined;
  // A Google photo is its own address; a live photo is read through our route.
  return key.startsWith("https://") ? key : `/api/profile/photo/${id}?v=${encodeURIComponent(key)}`;
}

/** The photo URL for a person, or undefined when they have none. */
export function useDpSrc(id: string | null | undefined): string | undefined {
  return srcFor(useContext(PhotosContext), id);
}

/**
 * The same, as a function, for code that draws many people at once into HTML (the
 * map pins) and so cannot call a hook per person. Changes identity when a photo
 * does, so a memo that depends on it redraws the pins.
 */
export function useDpLookup(): (id: string | null | undefined) => string | undefined {
  const photos = useContext(PhotosContext);
  return useCallback((id: string | null | undefined) => srcFor(photos, id), [photos]);
}

/**
 * The photo over a hand-drawn initials circle. The circle must be `relative`
 * and `overflow-hidden`; the initials stay underneath, so a photo that fails to
 * load leaves them showing.
 */
export function DpImg({ id, className }: { id: string | null | undefined; className?: string }) {
  const src = useDpSrc(id);
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a private, already-small WebP; next/image would proxy it again
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setFailed(src)}
      className={cn("pointer-events-none absolute inset-0 size-full rounded-full object-cover", className)}
    />
  );
}

/** The photo inside a shadcn <Avatar>, before its <AvatarFallback>. */
export function DpAvatarImage({ id, fallbackSrc }: { id: string | null | undefined; fallbackSrc?: string | null }) {
  const src = useDpSrc(id) ?? fallbackSrc ?? undefined;
  return src ? <AvatarImage src={src} alt="" /> : null;
}

/**
 * The photo at its own size: Google serves account photos small (96 px) unless the
 * address asks for more, so a Google address is asked for 800. A live photo is already
 * the stored one.
 */
function large(src: string): string {
  return src.includes("googleusercontent.com") ? src.replace(/=s\d+(-c)?$/, "=s800-c") : src;
}

/**
 * A person's avatar that opens their photo, big, when clicked. Without a photo it is
 * just the avatar (initials), and nothing opens. Works inside another dialog (the
 * person popup): the viewer is a dialog of its own, stacked above it.
 */
export function DpZoom({ id, name, children, className }: { id: string | null | undefined; name: string; children: React.ReactNode; className?: string }) {
  const src = useDpSrc(id);
  const [open, setOpen] = useState(false);
  if (!src) return <>{children}</>;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`${name}: view photo`}
        className={cn("cursor-zoom-in rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-white/70", className)}
      >
        {children}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent showCloseButton={false} className="w-auto max-w-[min(92vw,560px)] gap-0 overflow-hidden border-0 bg-black p-0 sm:max-w-[min(92vw,560px)]">
          <DialogTitle className="sr-only">{name}</DialogTitle>
          {/* eslint-disable-next-line @next/next/no-img-element -- a private photo already sized; next/image would proxy it again */}
          <img src={large(src)} alt={name} className="block max-h-[80vh] w-full object-contain" />
          <div className="flex items-center justify-between gap-3 bg-black px-4 py-3 text-sm font-medium text-white">
            <span className="truncate">{name}</span>
            <DialogClose aria-label="Close" className="flex size-8 items-center justify-center rounded-full bg-white/15 hover:bg-white/25">
              <X className="size-4" />
            </DialogClose>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
