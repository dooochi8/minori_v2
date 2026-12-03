declare const utcInstantBrand: unique symbol;
export type UtcInstant = string & { readonly [utcInstantBrand]: true };

export function isCanonicalUtc(value: unknown): value is UtcInstant {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(Date.parse(value)).toISOString() === value
  );
}
