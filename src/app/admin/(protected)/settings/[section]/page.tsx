import { notFound, permanentRedirect } from "next/navigation";
import { movedSection } from "@/lib/settings-sections";
import { LegacySettingsRedirect } from "@/components/admin/legacy-settings-redirect";

export const runtime = "nodejs";
type Props = { params: Promise<{ section: string }> };

const sectionAnchors = new Set(["site", "writing", "agent", "backup", "account"]);

export default async function LegacySettingsSectionPage({ params }: Props) {
  const { section } = await params;
  if (sectionAnchors.has(section)) return <LegacySettingsRedirect section={section} />;
  const destination = movedSection(section);
  if (!destination) notFound();
  permanentRedirect(destination);
}
