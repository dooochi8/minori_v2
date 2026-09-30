import { createHash, createHmac, timingSafeEqual } from "node:crypto";

// TEST ONLY: independent Node HMAC oracle, not the signing SDK and not an R2
// emulator. It accepts only this bounded PUT contract; never contacts an origin.
export function verifySyntheticPut({ url: rawUrl, method, headers, bytes, now, configuration }) {
  const url = new URL(rawUrl);
  const prefix = `/${configuration.bucketName}/`;
  if (url.origin !== `https://${configuration.accountId}.r2.cloudflarestorage.com` || !url.pathname.startsWith(prefix) || method !== "PUT") return null;
  const p = url.searchParams;
  const date = p.get("X-Amz-Date");
  if (!/^\d{8}T\d{6}Z$/u.test(date)) return null;
  const at = Date.parse(date.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/u, "$1-$2-$3T$4:$5:$6Z"));
  const seconds = Number(p.get("X-Amz-Expires"));
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 900 || now < at || now >= at + seconds * 1000) return null;
  const signedHeaders = "content-length;content-type;host";
  const scope = `${date.slice(0, 8)}/auto/s3/aws4_request`;
  const h = new Headers(headers);
  if (p.get("X-Amz-Algorithm") !== "AWS4-HMAC-SHA256" || p.get("X-Amz-Credential") !== `${configuration.accessKeyId}/${scope}` || p.get("X-Amz-SignedHeaders") !== signedHeaders || Number(h.get("content-length")) !== bytes.byteLength) return null;
  const received = p.get("X-Amz-Signature");
  if (!/^[a-f0-9]{64}$/u.test(received)) return null;
  p.delete("X-Amz-Signature");
  const encode = (value) => encodeURIComponent(value).replace(/[!'()*]/gu, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  const query = [...p].map(([key, value]) => [encode(key), encode(value)]).sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1).map((pair) => pair.join("=")).join("&");
  const canonicalHeaders = `content-length:${h.get("content-length")}\ncontent-type:${h.get("content-type")}\nhost:${url.host}\n`;
  const canonical = [method, url.pathname, query, canonicalHeaders, signedHeaders, "UNSIGNED-PAYLOAD"].join("\n");
  const sha = (text) => createHash("sha256").update(text).digest("hex");
  const hmac = (key, text) => createHmac("sha256", key).update(text).digest();
  let key = hmac(`AWS4${configuration.secretAccessKey}`, date.slice(0, 8));
  for (const part of ["auto", "s3", "aws4_request"]) key = hmac(key, part);
  const signature = hmac(key, ["AWS4-HMAC-SHA256", date, scope, sha(canonical)].join("\n"));
  return timingSafeEqual(signature, Buffer.from(received, "hex")) ? decodeURIComponent(url.pathname.slice(prefix.length)) : null;
}
