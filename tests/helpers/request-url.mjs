export function requestUrl(input) {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}
