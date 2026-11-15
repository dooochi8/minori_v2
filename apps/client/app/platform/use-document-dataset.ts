import { useEffect } from "react";

export function useDocumentDataset(name: string, value: string): void {
  useEffect(() => {
    document.documentElement.dataset[name] = value;
  }, [name, value]);
}
