import { useLocation, type MetaArgs } from "react-router";

import { UnmatchedScreen, unmatchedPage, unmatchedPageHeading } from "../route-fallback";

export function meta({ location }: Pick<MetaArgs, "location">) {
  const page = unmatchedPage(location.pathname);
  return [page.kind === "not_found" ? { title: "ページが見つかりません | minori" } : { title: `${unmatchedPageHeading(page)} | minori` }];
}

export default function NotFound() {
  const { pathname } = useLocation();
  return <UnmatchedScreen page={unmatchedPage(pathname)} />;
}
