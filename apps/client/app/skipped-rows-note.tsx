import type { ReactNode } from "react";

import { newerReleaseStep } from "./newer-release.js";
import "./skipped-rows-note.css";

export function SkippedRowsNote({ count, name }: { readonly count: number; readonly name: string }) {
  if (count === 0) return null;
  return <p className="skipped-rows-note" role="status">この画面では表示できない{name}が{count.toLocaleString("ja-JP")}件あります。{newerReleaseStep()}、表示できることがあります。</p>;
}

export function RowsWithSkippedNote({ shown, skipped, name, empty, children }: {
  readonly shown: number;
  readonly skipped: number;
  readonly name: string;
  readonly empty: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <>
      {shown > 0 ? children : skipped === 0 ? empty : null}
      <SkippedRowsNote count={skipped} name={name} />
    </>
  );
}
