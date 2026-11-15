import { useEffect, useState } from "react";

export interface ObjectUrlRegistry {
  readonly replace: (blob: Blob) => string;
  readonly revokeAll: () => void;
}

export function createObjectUrlRegistry(): ObjectUrlRegistry {
  const urls = new Set<string>();
  function revokeAll() {
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear();
  }
  return {
    replace(blob) {
      revokeAll();
      const url = URL.createObjectURL(blob);
      urls.add(url);
      return url;
    },
    revokeAll,
  };
}

export function useObjectUrls(): ObjectUrlRegistry {
  const [registry] = useState(createObjectUrlRegistry);
  useEffect(() => () => registry.revokeAll(), [registry]);
  return registry;
}
