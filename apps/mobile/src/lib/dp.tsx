import type { ImageSource } from "expo-image";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";

import { useAuth } from "./auth";
import { cameraSupported, fetchPhotos, isGooglePhoto, ownPhotoMissing, photoUrl, restoreGooglePhoto } from "./profile-photo";
import { supabase } from "./supabase";

/**
 * Profile photos across the app, and the rule that a worker has one before they check
 * in or out.
 *
 * One map of who has a photo (and under which key) is read when someone signs in and
 * kept current from the realtime feed: an update to a `profiles` row carries its new
 * `photo_key`. An avatar then needs only the person's id. The photos are private, so
 * each is read with this person's session as a bearer token.
 *
 * Someone signed in with Google has that photo already: it counts, shows everywhere,
 * and can be replaced by a live one (and brought back later). A photo, once there, is
 * only ever replaced, never removed.
 *
 * The gate: anyone with no photo at all is asked for one when the app opens (once per
 * launch, and they may close it) and on opening Me, and a check-in or check-out waits
 * until they have taken it. A build without the camera (one made before this) never
 * asks, so nobody is locked out by an app that cannot take the photo.
 */

type Photos = Record<string, string>;
type PhotosState = { photos: Photos; token: string | null };

/** Why the camera opened: the words above it differ. */
export type CaptureReason = "first" | "checkin" | "change";

type GateState = {
  /** This build can take a photo. */
  supported: boolean;
  /** The signed-in person has a photo: a live one, or their Google account's. */
  hasPhoto: boolean;
  /** No photo at all, on a build that can take one. */
  needsPhoto: boolean;
  /** Showing a live photo, with a Google photo they could go back to. */
  canRestoreGoogle: boolean;
  /** Back to the Google photo; an error message when that did not work. */
  restoreGoogle: () => Promise<string | null>;
  open: boolean;
  reason: CaptureReason;
  openCapture: (reason?: CaptureReason) => void;
  closeCapture: () => void;
  /**
   * For a check-in or check-out button: true (and the camera opens) when the photo is
   * still missing, so the caller stops; false to go ahead.
   */
  requirePhoto: () => boolean;
  /** A photo was saved under `key`: shown at once, before the realtime echo. */
  saved: (key: string) => void;
};

const PhotosContext = createContext<PhotosState>({ photos: {}, token: null });
const GateContext = createContext<GateState | null>(null);

/** Once the app is open, how long before asking for the photo, so it does not land mid-navigation. */
const ASK_AFTER_MS = 1500;

export function DpProvider({ children }: { children: React.ReactNode }) {
  const { session, profile, refresh } = useAuth();
  const token = session?.access_token ?? null;
  const userId = session?.user.id ?? null;
  // Kept with whose sign-in it was read for, so the next person never sees the last one's.
  const [loaded, setLoaded] = useState<{ for: string; photos: Photos } | null>(null);
  const photos = useMemo<Photos>(() => (loaded && loaded.for === userId ? loaded.photos : {}), [loaded, userId]);
  const setPhotos = useCallback(
    (update: (prev: Photos) => Photos) =>
      setLoaded((prev) => {
        if (!userId) return prev;
        const base = prev && prev.for === userId ? prev.photos : {};
        const next = update(base);
        return next === base && prev?.for === userId ? prev : { for: userId, photos: next };
      }),
    [userId],
  );

  // The map: read on sign-in and whenever the app comes back to the front. Per person,
  // not per token: the token refreshes hourly and the map does not need reading for that.
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    const load = async () => {
      const { data } = await supabase.auth.getSession();
      const current = data.session?.access_token;
      const next = current ? await fetchPhotos(current) : null;
      if (!cancelled && next) setLoaded({ for: userId, photos: next });
    };
    void load();
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") void load();
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [userId]);

  // Live: a profile's new photo key, straight from the change feed.
  useEffect(() => {
    if (!userId) return;
    const channel = supabase
      .channel(`dp-photos:${userId}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "profiles" }, (payload) => {
        const row = payload.new as { id?: string; photo_key?: string | null; avatar_url?: string | null } | null;
        const id = row?.id;
        if (!id) return;
        // A live photo, else the Google one (as the website's map decides), else none.
        const key = row.photo_key ?? (row.avatar_url && isGooglePhoto(row.avatar_url) ? row.avatar_url : undefined);
        setPhotos((prev) => {
          if (prev[id] === key) return prev;
          const next = { ...prev };
          if (key) next[id] = key;
          else delete next[id];
          return next;
        });
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId, setPhotos]);

  // The gate.
  const supported = useMemo(() => cameraSupported(), []);
  const hasPhoto = !!profile && !!(profile.photo_key || profile.avatar_url || photos[profile.id]);
  const needsPhoto = !!profile && supported && !hasPhoto;
  const canRestoreGoogle = !!profile?.photo_key && !!profile.avatar_url && isGooglePhoto(profile.avatar_url);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<CaptureReason>("first");

  const openCapture = useCallback(
    (why?: CaptureReason) => {
      if (!supported) return;
      setReason(why ?? (hasPhoto ? "change" : "first"));
      setOpen(true);
    },
    [supported, hasPhoto],
  );
  const closeCapture = useCallback(() => setOpen(false), []);
  const requirePhoto = useCallback(() => {
    if (!needsPhoto) return false;
    setReason("checkin");
    setOpen(true);
    return true;
  }, [needsPhoto]);

  const myId = profile?.id ?? null;
  const saved = useCallback(
    (key: string) => {
      if (myId) setPhotos((prev) => ({ ...prev, [myId]: key }));
      setOpen(false);
      // The signed-in profile carries photo_key too; read it again so every check agrees.
      void refresh();
    },
    [myId, refresh, setPhotos],
  );

  const restoreGoogle = useCallback(async () => {
    const result = await restoreGooglePhoto();
    if (!result.ok) return result.error;
    const google = profile?.avatar_url;
    if (myId && google) setPhotos((prev) => ({ ...prev, [myId]: google }));
    void refresh();
    return null;
  }, [profile?.avatar_url, myId, refresh, setPhotos]);

  // Your own live photo, checked to be really there: on launch and whenever the app
  // comes back to the front. Gone from the bucket (deleted by hand) while the profile
  // still names it, it is no photo: the website clears the key, the map falls back to
  // the Google photo (if any), the profile is read again, and the camera is asked for
  // like the first time (checking in and out waits for it again).
  const myKey = profile?.photo_key ?? null;
  const myGoogle = profile?.avatar_url && isGooglePhoto(profile.avatar_url) ? profile.avatar_url : null;
  useEffect(() => {
    if (!myId || !myKey) return;
    let cancelled = false;
    const check = async () => {
      if (!(await ownPhotoMissing(myId, myKey)) || cancelled) return;
      setPhotos((prev) => {
        const next = { ...prev };
        if (myGoogle) next[myId] = myGoogle;
        else delete next[myId];
        return next;
      });
      void refresh();
    };
    void check();
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") void check();
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [myId, myKey, myGoogle, refresh, setPhotos]);

  // Asked once per launch (and per person signing in), after an update or a new sign-in alike.
  const askedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!needsPhoto || !myId || askedFor.current === myId) return;
    // Marked only once it has actually opened: an effect re-run in the wait (which
    // cancels this timer) must not count as having asked.
    const t = setTimeout(() => {
      askedFor.current = myId;
      setReason("first");
      setOpen(true);
    }, ASK_AFTER_MS);
    return () => clearTimeout(t);
  }, [needsPhoto, myId]);

  // Signed out: the camera is never left open for the next person.
  const showing = open && !!userId;

  const photosValue = useMemo(() => ({ photos, token }), [photos, token]);
  const gateValue = useMemo<GateState>(
    () => ({ supported, hasPhoto, needsPhoto, canRestoreGoogle, restoreGoogle, open: showing, reason, openCapture, closeCapture, requirePhoto, saved }),
    [supported, hasPhoto, needsPhoto, canRestoreGoogle, restoreGoogle, showing, reason, openCapture, closeCapture, requirePhoto, saved],
  );

  return (
    <PhotosContext.Provider value={photosValue}>
      <GateContext.Provider value={gateValue}>{children}</GateContext.Provider>
    </PhotosContext.Provider>
  );
}

/** Where to read a person's photo from, or null when they have none. */
export function useDpSource(id: string | null | undefined): ImageSource | null {
  const { photos, token } = useContext(PhotosContext);
  const key = id ? photos[id] : undefined;
  return useMemo(() => {
    if (!id || !key) return null;
    // A Google photo is public at its own address; a live one is private, read with the session.
    if (isGooglePhoto(key)) return { uri: key };
    return { uri: photoUrl(id, key), headers: token ? { authorization: `Bearer ${token}` } : undefined, cacheKey: `dp:${key}` };
  }, [id, key, token]);
}

/** Where to read a photo from, for many people at once (the map): one function, not a hook per person. */
export function useDpLookup(): (id: string | null | undefined) => ImageSource | null {
  const { photos, token } = useContext(PhotosContext);
  return useCallback(
    (id: string | null | undefined) => {
      const key = id ? photos[id] : undefined;
      if (!id || !key) return null;
      // Small Google photos: a map circle is 30 points across.
      if (isGooglePhoto(key)) return { uri: key.replace(/=s\d+(-c)?$/, "=s96-c") };
      return { uri: photoUrl(id, key), headers: token ? { authorization: `Bearer ${token}` } : undefined, cacheKey: `dp:${key}` };
    },
    [photos, token],
  );
}

/** The profile-photo gate, for check-in buttons, Me and the camera host. */
export function useDpGate(): GateState {
  const gate = useContext(GateContext);
  if (!gate) throw new Error("useDpGate must be used inside <DpProvider>.");
  return gate;
}
