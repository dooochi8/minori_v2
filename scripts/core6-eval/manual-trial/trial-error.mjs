export class TrialError extends Error {
  constructor(message) {
    super(message);
    this.name = "TrialError";
  }
}

export class TrialStop extends TrialError {
  constructor(reason, message) {
    super(message);
    this.name = "TrialStop";
    this.reason = reason;
  }
}
