function luminance([red, green, blue]) {
  const linear = [red, green, blue].map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

const SRGB_CHANNELS = [
  { form: /^rgba?\((.+)\)$/u, scale: 1 },
  { form: /^color\(srgb (.+)\)$/u, scale: 255 },
];

function channels(color) {
  for (const { form, scale } of SRGB_CHANNELS) {
    const [, body] = form.exec(color) ?? [];
    const [red, green, blue, alpha = 1] = body?.match(/\d+(?:\.\d+)?(?:e-?\d+)?/gu)?.map(Number) ?? [];
    if (blue !== undefined && alpha === 1) return [red * scale, green * scale, blue * scale];
  }
  throw new Error(`コントラストを計算できない色の書き方: ${color}`);
}

export function contrastRatio(foreground, background) {
  const a = luminance(channels(foreground));
  const b = luminance(channels(background));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
