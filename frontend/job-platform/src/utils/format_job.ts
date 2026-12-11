export function format_employment_type(
  value: string | null | undefined,
): string | null {
  return value != null ? value.replaceAll("_", " ") : null;
}
