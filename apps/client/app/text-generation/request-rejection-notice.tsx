import type { Ref } from "react";

import type { TextRequestRejection } from "./hooks";
import { textRequestRejectionNotice } from "./copy";

export function TextRequestRejectionNotice({ rejection, noticeRef }: { readonly rejection: TextRequestRejection; readonly noticeRef: Ref<HTMLElement> }) {
  const notice = textRequestRejectionNotice(rejection);
  return (
    <section ref={noticeRef} tabIndex={-1} className="compose-source compose-source--notice compose-source--error" role="alert">
      <h2>{notice.title}</h2><p>{notice.message}</p>
    </section>
  );
}
