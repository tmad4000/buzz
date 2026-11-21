import * as React from "react";

/** A returned scope is a new visit, even when its string matches an older one. */
export function useQuickLineVisit(scope: string) {
  const visit = React.useMemo(() => ({ scope, active: false }), [scope]);
  const current = React.useRef(visit);
  current.current = visit;
  React.useLayoutEffect(() => {
    visit.active = true;
    return () => {
      visit.active = false;
    };
  }, [visit]);
  return React.useCallback(
    () => visit.active && current.current === visit,
    [visit],
  );
}
