"use client";

import { useEffect, useSyncExternalStore, type RefObject } from "react";
import type { gsap as Gsap } from "gsap";
import type { ScrollTrigger as ScrollTriggerT } from "gsap/ScrollTrigger";

/**
 * Motion that only scrolling, touching or a pointer can reveal waits for the
 * visitor's first such input.
 *
 * GSAP's ScrollTrigger measures the page when it registers, when each trigger
 * is created and again on `load`. During hydration each of those measurements
 * is a layout forced from inside a script task, which is the costliest kind of
 * work for a page's first seconds (PageSpeed's Speed Index counts every one of
 * them, and counts them late). Nothing it drives can be seen before the page
 * moves, so the measuring waits until the page is about to move.
 *
 * The library itself is fetched while the browser is idle after load, so the
 * first scroll only has to run the setup, not download it.
 */

const EVENTS = ["pointermove", "pointerdown", "touchstart", "wheel", "scroll", "keydown"] as const;

let fired = false;
let armed = false;
const waiting = new Set<() => void>();

function arm() {
  if (armed || typeof window === "undefined") return;
  armed = true;
  const fire = () => {
    if (fired) return;
    fired = true;
    for (const t of EVENTS) removeEventListener(t, fire, true);
    // Idle loops key off this too (globals.css): they stay still until then.
    document.documentElement.setAttribute("data-input", "");
    const run = [...waiting];
    waiting.clear();
    for (const cb of run) cb();
  };
  for (const t of EVENTS) addEventListener(t, fire, { passive: true, capture: true });
}

/** Runs `cb` on the visitor's first input (at once if it already happened). Returns an unsubscribe. */
export function onFirstInput(cb: () => void): () => void {
  if (fired) {
    cb();
    return () => {};
  }
  arm();
  waiting.add(cb);
  return () => {
    waiting.delete(cb);
  };
}

/** True once the visitor has moved, touched, scrolled or typed. False on the server. */
export function useFirstInput(): boolean {
  return useSyncExternalStore(
    onFirstInput,
    () => fired,
    () => false,
  );
}

export type ScrollKit = { gsap: typeof Gsap; ScrollTrigger: typeof ScrollTriggerT };

let kit: Promise<ScrollKit> | null = null;
const importKit = () => Promise.all([import("gsap"), import("gsap/ScrollTrigger")]);

/** GSAP with ScrollTrigger registered. Loaded once, shared by every caller. */
export function loadScrollKit(): Promise<ScrollKit> {
  kit ??= importKit().then(([{ gsap }, { ScrollTrigger }]) => {
    gsap.registerPlugin(ScrollTrigger);
    return { gsap, ScrollTrigger };
  });
  return kit;
}

let prefetched = false;
function prefetchWhenIdle() {
  if (prefetched || typeof window === "undefined") return;
  prefetched = true;
  // Fetch and evaluate only; registering the plugin is what measures the page.
  const go = () => void importKit().catch(() => {});
  const idle = () =>
    "requestIdleCallback" in window ? requestIdleCallback(go, { timeout: 4000 }) : setTimeout(go, 1500);
  if (document.readyState === "complete") idle();
  else addEventListener("load", idle, { once: true });
}

let refreshQueued = false;
/** One ScrollTrigger.refresh after a burst of setups, so triggers measure in priority order. */
function queueRefresh(k: ScrollKit) {
  if (refreshQueued) return;
  refreshQueued = true;
  requestAnimationFrame(() => {
    refreshQueued = false;
    k.ScrollTrigger.refresh();
  });
}

/**
 * Runs a GSAP/ScrollTrigger setup on the visitor's first input, inside a
 * `gsap.context` scoped to `scope` (selector strings resolve within it), and
 * reverts it on unmount. `setup` may return its own cleanup.
 */
export function useScrollKit(
  setup: (kit: ScrollKit) => void | (() => void),
  scope?: RefObject<Element | null>,
) {
  useEffect(() => {
    prefetchWhenIdle();
    let dead = false;
    let undo: void | (() => void);
    let ctx: gsap.Context | undefined;
    const off = onFirstInput(() => {
      void loadScrollKit().then((k) => {
        if (dead) return;
        ctx = k.gsap.context(() => {
          undo = setup(k);
        }, scope?.current ?? undefined);
        queueRefresh(k);
      });
    });
    return () => {
      dead = true;
      off();
      if (typeof undo === "function") undo();
      ctx?.revert();
    };
    // Set up once per mount, as useGSAP did: the setups read refs and stable
    // callbacks, never render-time values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
