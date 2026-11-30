/**
 * Backstops for one delivery step. Native calls carry their own, shorter
 * deadlines where they touch the network; these only guarantee that a call
 * which never settles cannot hold its conversation or the worker lock.
 */
export const DEFAULT_DEADLINES = {
  storage: 15_000,
  owns: 10_000,
  find: 90_000,
  prepare: 60_000,
  authorize: 60_000,
  publish: 60_000,
  agents: 180_000,
  /**
   * Time without upload progress, not total upload time. Native transcoding
   * (up to 600s) reports none, so this must exceed it.
   */
  uploadStall: 900_000,
};

const timedOut = (label: string, ms: number) =>
  new Error(`${label} timed out after ${Math.round(ms / 1_000)}s.`);

/** The abandoned call may still finish: callers must treat it as ambiguous. */
export function withDeadline<T>(
  work: Promise<T>,
  ms: number,
  label: string,
): Promise<T> {
  return withStallDeadline(() => work, ms, label);
}

/** `alive` restarts the deadline; it returns false once the step is abandoned. */
export function withStallDeadline<T>(
  start: (alive: () => boolean) => Promise<T>,
  ms: number,
  label: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let done = false;
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      timer = setTimeout(() => {
        done = true;
        reject(timedOut(label, ms));
      }, ms);
    };
    const settle = (action: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      action();
    };
    arm();
    start(() => {
      if (done) return false;
      clearTimeout(timer);
      arm();
      return true;
    }).then(
      (value) => settle(() => resolve(value)),
      (error: unknown) => settle(() => reject(error)),
    );
  });
}
