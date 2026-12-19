export const IOS_APP_VERSION_HEADER = "x-minori-ios-version";
export const IOS_APP_BUILD_HEADER = "x-minori-ios-build";
export const APP_UPDATE_REQUIRED_CODE = "APP_UPDATE_REQUIRED";
export const APP_UPDATE_REQUIRED_STATUS = 403;
export const APP_UPDATE_REQUIRED_MESSAGE = "新しい版があります。TestFlight で更新してください。";
export const APP_RELEASE_POLICY_INVALID_CODE = "APP_RELEASE_POLICY_INVALID";

const MAX_VERSION_PARTS = 3;
const MAX_COMPONENT = 999_999;
const COMPONENT = /^(?:0|[1-9][0-9]{0,5})$/u;
const BUILD = /^[1-9][0-9]{0,5}$/u;
const MINIMUM = /^([0-9.]+) \(([0-9]+)\)$/u;

export interface IosAppRelease {
  readonly version: readonly [number, number, number];
  readonly build: number;
}

export type IosReleaseHeaders = {
  readonly version: string | null;
  readonly build: string | null;
};

export type IosReleasePolicy =
  | { readonly kind: "unset" }
  | { readonly kind: "minimum"; readonly minimum: IosAppRelease }
  | { readonly kind: "invalid" };

export type IosReleaseDecision = "allowed" | "update_required";

function parseVersion(value: string): IosAppRelease["version"] | undefined {
  const parts = value.split(".");
  if (parts.length > MAX_VERSION_PARTS || !parts.every((part) => COMPONENT.test(part))) return undefined;
  const [major = 0, minor = 0, patch = 0] = parts.map(Number);
  return [major, minor, patch];
}

function parseBuild(value: string): number | undefined {
  if (!BUILD.test(value)) return undefined;
  const build = Number(value);
  return build <= MAX_COMPONENT ? build : undefined;
}

export function parseIosAppRelease(version: string, build: string): IosAppRelease | undefined {
  const parsedVersion = parseVersion(version);
  const parsedBuild = parseBuild(build);
  return parsedVersion === undefined || parsedBuild === undefined ? undefined : { version: parsedVersion, build: parsedBuild };
}

export function formatIosAppRelease(release: IosAppRelease): string {
  return `${release.version.join(".")} (${release.build})`;
}

export function compareIosAppRelease(left: IosAppRelease, right: IosAppRelease): -1 | 0 | 1 {
  const leftKey = [...left.version, left.build];
  const rightKey = [...right.version, right.build];
  for (const [index, value] of leftKey.entries()) {
    const other = rightKey[index] ?? 0;
    if (value !== other) return value < other ? -1 : 1;
  }
  return 0;
}

export function parseIosReleasePolicy(value: string | undefined): IosReleasePolicy {
  if (value === undefined || value === "") return { kind: "unset" };
  const match = MINIMUM.exec(value);
  const minimum = match === null ? undefined : parseIosAppRelease(match[1] ?? "", match[2] ?? "");
  return minimum === undefined ? { kind: "invalid" } : { kind: "minimum", minimum };
}

export function decideIosRelease(
  minimum: IosAppRelease,
  headers: IosReleaseHeaders,
): IosReleaseDecision {
  if (headers.version === null && headers.build === null) return "allowed";
  const release = headers.version === null || headers.build === null
    ? undefined
    : parseIosAppRelease(headers.version, headers.build);
  return release !== undefined && compareIosAppRelease(release, minimum) >= 0 ? "allowed" : "update_required";
}
