import type { ComposeLeaveDialogCopy } from "../compose-leave-guard";

export function illustNavigationDiscardsInput(
  current: Readonly<{ pathname: string; search: string }>,
  next: Readonly<{ pathname: string; search: string }>,
): boolean {
  return current.pathname !== next.pathname;
}

export const illustLeaveDialogCopy = {
  classPrefix: "illust",
  discardedInput: "入力した内容と画風",
} satisfies ComposeLeaveDialogCopy;
