import * as React from "react";

/**
 * Tracks the virtualizer's bottom reports into MessageTimeline's semantic
 * tail: while the reader is away from the bottom, the virtualizer's logical
 * tail stays frozen (Zulip-style) and live arrivals wait behind the "new
 * messages" affordance. Moved verbatim out of MessageTimeline (12.1), plus
 * the latch expiry below.
 */
export function useSemanticTimelineBottom({
  channelId,
  isSemanticallyAtBottom,
  setIsSemanticallyAtBottom,
  onVirtualizerAtBottomStateChange,
}: {
  channelId: string | null | undefined;
  isSemanticallyAtBottom: boolean;
  setIsSemanticallyAtBottom: (atBottom: boolean) => void;
  onVirtualizerAtBottomStateChange: (atBottom: boolean) => void;
}) {
  const hasConfirmedVirtualizerBottomRef = React.useRef(false);
  const bottomConfirmationChannelRef = React.useRef(channelId);
  if (bottomConfirmationChannelRef.current !== channelId) {
    bottomConfirmationChannelRef.current = channelId;
    hasConfirmedVirtualizerBottomRef.current = false;
  }
  const suppressNextSemanticBottomRef = React.useRef(false);
  // Bumped whenever the latch is armed, so the lapse below re-runs even when
  // the frozen state does not change (review REVIEW-121D-LATCH-SONNET (1)).
  const [latchEpoch, setLatchEpoch] = React.useState(0);
  const semanticAtBottomRef = React.useRef(isSemanticallyAtBottom);
  semanticAtBottomRef.current = isSemanticallyAtBottom;
  const semanticBottomRafRef = React.useRef<number | null>(null);
  const queueSemanticBottom = React.useCallback(
    (atBottom: boolean) => {
      semanticAtBottomRef.current = atBottom;
      if (semanticBottomRafRef.current !== null) {
        window.cancelAnimationFrame(semanticBottomRafRef.current);
      }
      semanticBottomRafRef.current = window.requestAnimationFrame(() => {
        semanticBottomRafRef.current = null;
        setIsSemanticallyAtBottom(atBottom);
      });
    },
    [setIsSemanticallyAtBottom],
  );
  React.useEffect(
    () => () => {
      if (semanticBottomRafRef.current !== null) {
        window.cancelAnimationFrame(semanticBottomRafRef.current);
      }
    },
    [],
  );
  const handleVirtualizerAtBottomStateChange = React.useCallback(
    (atBottom: boolean) => {
      // Virtua can emit an intermediate non-bottom offset while its initial
      // scroll-to-end is still converging. Do not turn that mount transient
      // into a semantic dataset freeze: wait until this channel has reached a
      // confirmed bottom once, then track genuine bottom -> history movement.
      if (atBottom) {
        hasConfirmedVirtualizerBottomRef.current = true;
        onVirtualizerAtBottomStateChange(true);
        if (suppressNextSemanticBottomRef.current) {
          // Freezing the tail shortens Virtua's model and can itself make the
          // current offset report "at bottom". That synthetic transition must
          // not immediately release the snapshot and oscillate forever.
          suppressNextSemanticBottomRef.current = false;
        } else if (!semanticAtBottomRef.current) {
          queueSemanticBottom(true);
        }
      } else if (hasConfirmedVirtualizerBottomRef.current) {
        onVirtualizerAtBottomStateChange(false);
        if (semanticAtBottomRef.current) {
          suppressNextSemanticBottomRef.current = true;
          setLatchEpoch((epoch) => epoch + 1);
          queueSemanticBottom(false);
        }
      }
    },
    [onVirtualizerAtBottomStateChange, queueSemanticBottom],
  );
  // The latch's purpose (#1698, b0ad2b66d): freezing the tail can drop
  // arrivals from Virtua's model, so the reader's unchanged offset reads as
  // the bottom; that one synthetic report must not release the snapshot, or
  // the tail would freeze and release forever. It comes from the scroll
  // event of the frame after the frozen tail commits.
  // Lane d121x (autoexpand :77 r2, wheel return 0/8): when the freeze
  // shortened nothing (no arrival yet), no synthetic report comes, the latch
  // stayed armed, and it swallowed the reader's own return to the bottom:
  // arrivals stayed behind the pill until another scroll. So the latch lapses
  // two frames after the frozen tail commits, past the synthetic report.
  // Keyed on the arming too: a return and a leave in the same frame re-arm
  // the latch while the frozen state never changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: latchEpoch re-runs the lapse for each arming
  React.useEffect(() => {
    if (isSemanticallyAtBottom || !suppressNextSemanticBottomRef.current)
      return;
    let second: number | null = null;
    const first = window.requestAnimationFrame(() => {
      second = window.requestAnimationFrame(() => {
        suppressNextSemanticBottomRef.current = false;
      });
    });
    return () => {
      window.cancelAnimationFrame(first);
      if (second !== null) window.cancelAnimationFrame(second);
    };
  }, [isSemanticallyAtBottom, latchEpoch]);

  return handleVirtualizerAtBottomStateChange;
}
