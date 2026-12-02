import { useLocation } from "react-router";

import { UnmatchedScreen, unmatchedPage } from "../route-fallback";

export function meta({ location }: { location: { pathname: string } }) {
  const page = unmatchedPage(location.pathname);
  return [page.kind === "not_found" ? { title: "ページが見つかりません | minori" } : { title: `${page.featureName}は準備中です | minori` }];
}

export default function NotFound() {
  const { pathname } = useLocation();
  return <UnmatchedScreen page={unmatchedPage(pathname)} />;
}
