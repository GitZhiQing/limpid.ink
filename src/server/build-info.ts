import packageJson from "../../package.json";

/** Which release this process runs. The version comes from package.json (a release tag always
 *  matches it); the commit is baked into the image at build time and is absent in local runs. */
export function buildInfo() {
  const revision = process.env.LIMPID_REVISION?.trim();
  return { version: packageJson.version, revision: revision && /^[0-9a-f]{7,40}$/i.test(revision) ? revision.slice(0, 12).toLowerCase() : null };
}
