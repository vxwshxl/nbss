import type { Metadata } from "next";

import { PeopleView } from "@/components/console/views/people-view";

export const metadata: Metadata = { title: "Guard Relievers" };
export const dynamic = "force-dynamic";

export default async function GuardRelieversPage() {
  return <PeopleView kind="guard_reliever" />;
}
