import { useEffect } from "react";
import { useNavigate, useRouteError } from "react-router-dom";

import { ErrorFallback } from "@/components/c-pattern/errors/ErrorFallback";

export function RouteErrorFallback({ fullScreen = false }: { fullScreen?: boolean }) {
  const error = useRouteError();
  const navigate = useNavigate();

  useEffect(() => {
    console.error("A route render error occurred.", error);
  }, [error]);

  return <ErrorFallback fullScreen={fullScreen} onGoHome={() => void navigate("/")} />;
}
