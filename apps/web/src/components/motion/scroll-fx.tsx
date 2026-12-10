"use client";

import { useRef } from "react";
import { useScrollKit } from "@/lib/scroll-kit";
import { cn } from "@/lib/utils";

const calm = "(prefers-reduced-motion: no-preference)";

// Every effect here is set up on the visitor's first input (lib/scroll-kit): none of them
// can be seen before the page moves, and setting one up measures the page.

/** Moves its child against the scroll — `speed` is the yPercent travelled across the viewport. */
export function Parallax({ speed = 12, className, children }: { speed?: number; className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useScrollKit(({ gsap }) => {
    const mm = gsap.matchMedia();
    mm.add(calm, () => {
      gsap.fromTo(
        ref.current!.firstElementChild,
        { yPercent: -speed / 2 },
        { yPercent: speed / 2, ease: "none", scrollTrigger: { trigger: ref.current, start: "top bottom", end: "bottom top", scrub: true } },
      );
    });
    return () => mm.revert();
  }, ref);
  return (
    <div ref={ref} className={cn("overflow-hidden", className)}>
      {children}
    </div>
  );
}

/**
 * Starts as an inset, rounded card and opens to full bleed as it reaches the top. The card
 * shape is in CSS from the first paint, so it does not jump when the scroll effect starts.
 */
export function ExpandOnScroll({ className, children }: { className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useScrollKit(({ gsap }) => {
    const mm = gsap.matchMedia();
    mm.add(calm, () => {
      gsap.fromTo(
        ref.current,
        { clipPath: "inset(6% 7% 6% 7% round 24px)" },
        {
          clipPath: "inset(0% 0% 0% 0% round 0px)",
          ease: "none",
          scrollTrigger: { trigger: ref.current, start: "top 90%", end: "top 10%", scrub: true },
        },
      );
      gsap.fromTo("[data-zoom]", { scale: 1.18 }, { scale: 1, ease: "none", scrollTrigger: { trigger: ref.current, start: "top bottom", end: "bottom top", scrub: true } });
    });
    return () => mm.revert();
  }, ref);
  return (
    <div
      ref={ref}
      className={cn(
        "overflow-hidden motion-safe:[clip-path:inset(6%_7%_6%_7%_round_24px)] motion-safe:[&_[data-zoom]]:[transform:scale(1.18)]",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * Rises and fades in once, when it enters the viewport. Anything already on screen when the
 * effect starts stays put: it has been read, and hiding it to replay would only flash.
 */
export function FadeUp({ className, children, delay = 0 }: { className?: string; children: React.ReactNode; delay?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useScrollKit(({ gsap }) => {
    const el = ref.current;
    if (!el || el.getBoundingClientRect().top < window.innerHeight * 0.88) return;
    const mm = gsap.matchMedia();
    mm.add(calm, () => {
      gsap.from(el, { y: 32, opacity: 0, duration: 0.9, delay, ease: "power3.out", scrollTrigger: { trigger: el, start: "top 88%", once: true } });
    });
    return () => mm.revert();
  }, ref);
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}

/** Slides a row sideways with the scroll (the angled photo strip). */
export function Drift({ distance = 120, className, children }: { distance?: number; className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useScrollKit(({ gsap }) => {
    const mm = gsap.matchMedia();
    mm.add(calm, () => {
      gsap.fromTo(ref.current, { x: distance / 2 }, { x: -distance / 2, ease: "none", scrollTrigger: { trigger: ref.current, start: "top bottom", end: "bottom top", scrub: true } });
    });
    return () => mm.revert();
  }, ref);
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
