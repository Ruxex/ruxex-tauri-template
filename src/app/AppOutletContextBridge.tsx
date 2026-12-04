import { Outlet, useOutletContext } from "react-router-dom";

import type { AppOutletContext } from "./app-outlet-context";

export function AppOutletContextBridge() {
  const context = useOutletContext<AppOutletContext | undefined>();
  return <Outlet context={context} />;
}
