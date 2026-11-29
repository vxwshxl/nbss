import type { Metadata } from "next";

import { PeopleView } from "@/components/console/views/people-view";

export const metadata: Metadata = { title: "Field Officers" };
export const dynamic = "force-dynamic";

export default async function FieldOfficersPage() {
  return <PeopleView kind="field_officer" />;
}
