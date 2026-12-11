import { requireAdminPage } from "@/server/auth-page";
import { mediaService } from "@/server/media";
import { MediaWorkspace } from "@/components/admin/media-workspace";

export const metadata = { title: "媒体库" };
export default async function MediaPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage();
  const { item } = await searchParams;
  return <MediaWorkspace initial={mediaService().list()} initialItem={typeof item === "string" && item.length <= 120 ? item : null} />;
}
