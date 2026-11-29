import { appVersionLabel } from "@nbss/shared/app-version";
import type { Metadata } from "next";
import Link from "next/link";
import { ExternalLink, IdCard, Smartphone, UserRound } from "lucide-react";

import { Mark } from "@/components/brand";
import { PageHeader } from "@/components/console/page-header";
import { DetailsForm } from "@/components/console/profile-forms";
import { myProfilePreview } from "@/app/console/guards/preview";
import { PersonCard } from "@/components/console/person-preview";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { site } from "@/content/site";
import { requireSession } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { isStaff } from "@nbss/shared/identity";

export const metadata: Metadata = { title: "My profile" };
export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const { profile } = await requireSession();
  const [card, device] = await Promise.all([
    myProfilePreview(),
    // The phone the app last reported from, with what it has allowed.
    (await supabaseServer())
      .from("guard_devices")
      .select("*")
      .eq("profile_id", profile.id)
      .order("last_seen_at", { ascending: false })
      .limit(1)
      .maybeSingle()
      .then((r) => r.data),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Account" title="My profile" />

      {/* Identity first, and read-only: the same card the office sees in the person
          popup (photo, how you sign in, your code, contact, and for guards your post
          and last 30 days). The employee code and the role are set by the office;
          showing them as fields somebody can type into is the fastest way to get asked
          why saving them does nothing. */}
      <section className="overflow-hidden rounded-2xl border border-app-line-soft bg-card shadow-sm">
        {"error" in card ? (
          <p className="p-8 text-sm text-muted-foreground">{card.error}</p>
        ) : (
          <PersonCard p={card} links={isStaff(profile.role)}>
            <p className="flex items-start gap-2 text-xs text-muted-foreground">
              <IdCard className="mt-0.5 size-3.5 shrink-0" />
              Your employee code and your role are set by the office. If either is wrong, the operations desk
              changes it and the change is recorded in the audit log. Your photo is taken in the NBSS app (Me → tap
              your photo).
            </p>
          </PersonCard>
        )}
      </section>

      {device && (
        <Panel tone="sky" title="Your phone" icon={Smartphone}>
          <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
            <Fact label="Phone" value={[device.brand, device.model].filter(Boolean).join(" ") || "Unknown phone"} />
            <Fact label="App" value={device.app_version ? appVersionLabel(device.app_version).replace(/^app /, "") : "-"} />
            <Fact label="Approval" value={device.status === "approved" ? "Approved" : device.status === "pending" ? "Waiting for approval" : "Blocked"} />
            <Fact
              label="Location"
              value={device.location_permission === "always" ? "Allowed all the time" : device.location_permission === "foreground" ? "Only while using the app" : device.location_permission === "denied" ? "Not allowed" : "Not reported"}
            />
            <Fact label="Notifications" value={device.notifications_enabled == null ? "Not reported" : device.notifications_enabled ? "Allowed" : "Blocked"} />
            <Fact
              label="Camera"
              value={device.camera_permission === "granted" ? "Allowed" : device.camera_permission === "denied" ? "Not allowed yet" : device.camera_permission === "blocked" ? "Blocked" : "Not reported"}
            />
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">
            As the app last reported it{device.permissions_at ? `, ${new Date(device.permissions_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}` : ""}. Change
            these in the app: Me → Permissions.
          </p>
        </Panel>
      )}

      <Panel tone="emerald" title="Your details" icon={UserRound}>
        <DetailsForm fullName={profile.full_name} phone={profile.phone ?? ""} />
      </Panel>

      {/* The console's mark leads to the dashboard, so the way back out to the
          public site lives here: findable, but not a click somebody makes by
          accident in the middle of a shift. */}
      <Panel tone="slate" title="Public website" icon={ExternalLink}>
        <div className="flex flex-wrap items-center gap-4">
          <Mark size={40} />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{site.name}</p>
            <p className="text-sm text-muted-foreground">
              Services, training, careers and the enquiry forms.
            </p>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link href="/">
              Visit the site
              <ExternalLink data-icon="inline-end" />
            </Link>
          </Button>
        </div>
      </Panel>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}
