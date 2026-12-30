export function promptDataBlock(label: string, value: string): readonly [string, string, string] {
  let marker = label;
  while (value.includes(`END ${marker}`)) marker += "x";
  return [`BEGIN ${marker}`, value, `END ${marker}`];
}

export function promptDataSection(heading: string, label: string, value: string | null): readonly string[] {
  return [`${heading}:`, ...(value === null ? ["指定なし"] : promptDataBlock(label, value))];
}
