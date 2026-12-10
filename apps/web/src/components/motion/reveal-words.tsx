"use client";

import { useRef } from "react";
import { useScrollKit } from "@/lib/scroll-kit";
import { cn } from "@/lib/utils";

/**
 * Words brighten one by one as the block scrolls through the viewport. Segments marked
 * `strong` start brighter, so the sentence reads before the reveal finishes.
 *
 * The words are dimmed only once the visitor first scrolls or touches the page (lib/scroll-kit),
 * so the text is fully legible before then and without script.
 */
export function RevealWords({
  segments,
  as: Tag = "p",
  className,
  dim = 0.18,
}: {
  segments: { text: string; strong?: boolean }[];
  as?: "p" | "h2" | "h3";
  className?: string;
  dim?: number;
}) {
  const ref = useRef<HTMLElement>(null);

  useScrollKit(({ gsap }) => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        gsap.fromTo(
          "[data-word]",
          { opacity: (_i, el: HTMLElement) => (el.dataset.strong ? Math.max(dim, 0.45) : dim) },
          {
            opacity: 1,
            ease: "none",
            stagger: 0.08,
            scrollTrigger: { trigger: ref.current, start: "top 82%", end: "bottom 45%", scrub: true },
          },
        );
      });
      return () => mm.revert();
  }, ref);

  return (
    <Tag ref={ref as never} className={cn(className)}>
      {segments.flatMap((seg, si) =>
        seg.text.split(/(\s+)/).map((part, wi) =>
          /^\s+$/.test(part) || part === "" ? (
            part
          ) : (
            <span key={`${si}-${wi}`} data-word data-strong={seg.strong ? "" : undefined} className={cn(seg.strong && "font-medium")}>
              {part}
            </span>
          ),
        ),
      )}
    </Tag>
  );
}
