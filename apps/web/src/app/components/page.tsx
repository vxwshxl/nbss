import type { Metadata } from "next";

import { Gallery } from "@/components/console/gallery";
import { istToday, readPeriod } from "@/lib/period";

export const metadata: Metadata = {
  title: "Components",
  robots: { index: false, follow: false },
};

/** Every piece of the console UI on one page, for checking them side by side. */
export default async function ComponentsPage({ searchParams }: { searchParams: Promise<{ period?: string; at?: string }> }) {
  const today = istToday();
  const { period, at } = readPeriod(await searchParams, today);
  return <Gallery period={period} at={at} today={today} />;
}
