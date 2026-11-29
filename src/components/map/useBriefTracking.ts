import { useEffect, useState } from "react";

/**
 * Live React marker views are snapshotted by Google Maps; with
 * tracksViewChanges off they can be captured before layout (or before an icon
 * font draws) and come out blank. Track briefly after mount and whenever `dep`
 * changes, then stop, so the redraw cost is paid only for a moment.
 */
export function useBriefTracking(dep: unknown, ms = 600): boolean {
  const [tracking, setTracking] = useState(true);
  useEffect(() => {
    setTracking(true);
    const t = setTimeout(() => setTracking(false), ms);
    return () => clearTimeout(t);
  }, [dep, ms]);
  return tracking;
}
