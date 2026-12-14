import { permanentRedirect } from "next/navigation";
import { legacySection, settingsHref } from "@/lib/settings-sections";

// The old address of maintenance, now parts of the settings: ?tab= picks which, ?item= carries over.
export default async function MaintenancePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { tab, item } = await searchParams;
  const place = legacySection("maintenance", typeof tab === "string" ? tab : null);
  permanentRedirect(settingsHref(place, typeof item === "string" && place.section === "maintenance" ? `item=${encodeURIComponent(item)}` : ""));
}
