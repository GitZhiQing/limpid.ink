import { permanentRedirect } from "next/navigation";

// Categories are managed in the sidebar and tags in /admin/tags; old links to the combined page land there.
export default function OldTaxonomyPage() {
  permanentRedirect("/admin/tags");
}
