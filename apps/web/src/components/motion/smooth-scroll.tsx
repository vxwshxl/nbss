"use client";

import Lenis from "lenis";
import { useEffect } from "react";
import { loadScrollKit } from "@/lib/scroll-kit";

/**
 * Lenis driven from gsap.ticker, so smooth scrolling and every ScrollTrigger share one clock
 * (ADR 009). Marketing surface only. Off entirely under prefers-reduced-motion.
 *
 * Starts on the visitor's first wheel, touch, key or pointer press, not on load: once on
 * GSAP's ticker it lays the page out every frame, scrolling or not, which on a page nobody
 * has touched yet is pure cost. Until then the browser scrolls natively.
 */
export function SmoothScroll() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let stop: (() => void) | null = null;
    let started = false;
    let dead = false;
    const start = () => {
      if (started) return;
      started = true;
      for (const type of WAKE) window.removeEventListener(type, start);
      void loadScrollKit().then(({ gsap, ScrollTrigger }) => {
        if (dead) return;
        const lenis = new Lenis({ lerp: 0.1, anchors: { offset: -72 } });
        lenis.on("scroll", ScrollTrigger.update);
        const tick = (time: number) => lenis.raf(time * 1000);
        gsap.ticker.add(tick);
        gsap.ticker.lagSmoothing(0);
        // Sections that scroll the page themselves (the home film) glide with the same easing.
        (window as Window & { __lenis?: Lenis }).__lenis = lenis;
        stop = () => {
          gsap.ticker.remove(tick);
          gsap.ticker.lagSmoothing(500, 33);
          delete (window as Window & { __lenis?: Lenis }).__lenis;
          lenis.destroy();
        };
      });
    };
    for (const type of WAKE) window.addEventListener(type, start, { passive: true });
    return () => {
      dead = true;
      for (const type of WAKE) window.removeEventListener(type, start);
      stop?.();
    };
  }, []);
  return null;
}

/** The first of these from the visitor starts smooth scrolling. */
const WAKE = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
