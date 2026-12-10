import { requireAdminPage } from "@/server/auth-page";
import { mediaService } from "@/server/media";
import { MediaWorkspace } from "@/components/admin/media-workspace";

export const metadata = { title: "媒体库" };
export default async function MediaPage() {
  await requireAdminPage();
  return <MediaWorkspace initial={mediaService().list()} />;
}
