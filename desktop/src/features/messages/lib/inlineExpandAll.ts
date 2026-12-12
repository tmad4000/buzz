// Expand-all is remembered per inline thread for this app session only, so a
// thread that scrolls out of the virtualized timeline (or a channel switch)
// comes back the way the reader left it. A restart returns to the preview.
const sessionExpandAll = new Map<string, boolean>();

export function loadExpandAll(key: string) {
  return sessionExpandAll.get(key) ?? false;
}

export function saveExpandAll(key: string, all: boolean) {
  if (all) sessionExpandAll.set(key, true);
  else sessionExpandAll.delete(key);
}
