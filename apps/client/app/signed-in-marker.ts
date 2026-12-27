import { webStorage } from "./platform/web-storage.js";

export const SIGNED_IN_MARKER_KEY = "minori:signed-in";

export type SignedInMemory = "signed_in" | "signed_out" | "unreadable";

type MarkerStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function createSignedInMarker(access: () => MarkerStorage) {
  return {
    read(): SignedInMemory {
      try {
        return access().getItem(SIGNED_IN_MARKER_KEY) === null ? "signed_out" : "signed_in";
      } catch {
        return "unreadable";
      }
    },
    remember(): void {
      try {
        access().setItem(SIGNED_IN_MARKER_KEY, "1");
      } catch {
        return;
      }
    },
    forget(): void {
      try {
        access().removeItem(SIGNED_IN_MARKER_KEY);
      } catch {
        return;
      }
    },
  };
}

export const signedInMarker = createSignedInMarker(() => webStorage("local"));
