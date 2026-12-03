/**
 * Sanitizes a user-supplied value before interpolating it into a PostgREST `.or()` filter string.
 * Trims whitespace, caps length at 100 characters, and strips characters that can break
 * or inject PostgREST filter operators/grouping.
 */
export function sanitizeOrFilterValue(raw: string): string {
  return (raw || "")
    .trim()
    .slice(0, 100)
    .replace(/[,()*:\\'"]/g, "");
}
