/**
 * URL of a file in public/ (or a dev-server endpoint), relative to where the game is served.
 * The build uses a relative base, so the same files work at https://fpo.ameborsa.com/ and https://ameborsa.com/fpo/.
 */
export function assetUrl(path: string): string {
  return import.meta.env.BASE_URL + path.replace(/^\//, '');
}
