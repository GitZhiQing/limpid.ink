import { requireAdminPage } from "@/server/auth-page";
import { mediaService } from "@/server/media";
import { MediaWorkspace } from "@/components/admin/media-workspace";

export const metadata = { title: "素材" };
export default async function MediaPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage();
  const { item } = await searchParams;
  // ?item=<id> opens that image in the viewer; the old form ?item=media:<id> still works.
  const id = typeof item === "string" ? item.replace(/^media:/, "") : "";
  return <MediaWorkspace initial={mediaService().list()} initialItem={/^[0-9a-f-]{36}$/.test(id) ? id : null} />;
}
