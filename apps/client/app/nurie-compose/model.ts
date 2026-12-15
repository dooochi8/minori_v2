import type { ComposeLeaveDialogCopy } from "../compose-leave-guard";

export function nurieNavigationDiscardsInput(
  current: Readonly<{ pathname: string; search: string }>,
  next: Readonly<{ pathname: string; search: string }>,
): boolean {
  return current.pathname !== next.pathname;
}

export const nurieLeaveDialogCopy = {
  classPrefix: "nurie",
  discardedInput: "入力したテーマと対象年齢",
} satisfies ComposeLeaveDialogCopy;
