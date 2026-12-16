export class FanWriteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FanWriteError";
  }
}

export class FanWriteTimeoutError extends FanWriteError {
  constructor() {
    super(
      "Manual fan write timed out; output is unconfirmed and the hardware write may still complete",
    );
    this.name = "FanWriteTimeoutError";
  }
}

export class FanWriteBusyError extends FanWriteError {
  constructor() {
    super(
      "A previous fan write is still unconfirmed; wait for it to complete before trying again",
    );
    this.name = "FanWriteBusyError";
  }
}

export function isFanWriteError(error: unknown): error is FanWriteError {
  return error instanceof FanWriteError;
}
