import { useRef } from "react";

import { useFocusOnChange } from "../platform/use-focus-on-change.js";
import type { TextSubmissionNotice } from "./hooks";
import { TextRequestRejectionNotice } from "./request-rejection-notice";

export function TextRequestRejectionRegion({ submission }: { readonly submission: TextSubmissionNotice | undefined }) {
  const region = useRef<HTMLElement>(null);
  const rejection = submission?.kind === "request_rejected" ? submission : null;
  useFocusOnChange(rejection, () => region.current);
  return rejection === null ? null : <TextRequestRejectionNotice rejection={rejection} noticeRef={region} />;
}
