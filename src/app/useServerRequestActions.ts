import { useCallback } from "react";
import { rejectServerRequestWithMessage, resolveServerRequest } from "@/app-server/api";

export function useServerRequestActions() {
  const resolve = useCallback(
    (requestId: string | number, result: unknown) => resolveServerRequest(requestId, result),
    [],
  );
  const reject = useCallback(
    (requestId: string | number, message: string) => rejectServerRequestWithMessage(requestId, message),
    [],
  );
  return { resolve, reject };
}
