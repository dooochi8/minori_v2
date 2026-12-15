export type ComposeLeaveDestination = "navigation" | "garden";

export interface ComposeLeaveDialogCopy {
  readonly prefix: string;
  readonly navigationLead: string;
  readonly discardedInput: string;
  readonly afterDiscard: string;
}

export interface LockableComposeLeaveDialogCopy extends ComposeLeaveDialogCopy {
  readonly lockedNotice: string;
}
