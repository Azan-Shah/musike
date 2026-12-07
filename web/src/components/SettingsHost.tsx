import { lazy, Suspense, useEffect, useState } from "react";
import { useUi } from "../stores/ui";

const SettingsDialog = lazy(() => import("./SettingsDialog").then(module => ({ default: module.SettingsDialog })));

export function SettingsHost() {
  const open = useUi(state => state.settingsOpen);
  const [visited, setVisited] = useState(false);
  useEffect(() => { if (open) setVisited(true); }, [open]);
  return open || visited ? <Suspense fallback={null}><SettingsDialog /></Suspense> : null;
}
