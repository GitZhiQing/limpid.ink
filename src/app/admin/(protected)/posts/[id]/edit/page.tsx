import { permanentRedirect } from "next/navigation";

// The editor moved from /admin/posts/:id/edit to /admin/posts/:id; bookmarks keep working.
export default async function OldEditAddress({ params }: { params: Promise<{ id: string }> }) {
  permanentRedirect(`/admin/posts/${encodeURIComponent((await params).id)}`);
}
