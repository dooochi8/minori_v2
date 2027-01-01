import { isRecord } from "../packages/contracts/src/record.ts";

export function recordOf(shape) {
  return (value) => {
    if (!isRecord(value)) throw new Error(`${shape}にする`);
    return value;
  };
}
