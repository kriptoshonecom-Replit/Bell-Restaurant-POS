/** Resolve packaged menu photos and private-bucket upload paths through this artifact's base route. */
export function menuImageSrc(path: string | null | undefined): string | null {
  if (!path) return null;
  if (path.startsWith("/objects/")) return `${import.meta.env.BASE_URL}api/storage${path}`;
  return `${import.meta.env.BASE_URL}${path}`;
}
