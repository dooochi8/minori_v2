import { useSearchParams } from "react-router";

export interface PageParamsMove {
  readonly scroll: "keep" | "top";
  readonly replace?: boolean;
}

export type SetPageParams = (update: (previous: URLSearchParams) => URLSearchParams, move: PageParamsMove) => void;

export function usePageParams(): readonly [URLSearchParams, SetPageParams] {
  const [params, setParams] = useSearchParams();
  return [params, (update, { scroll, replace = false }) => setParams(update, { replace, preventScrollReset: scroll === "keep" })];
}
