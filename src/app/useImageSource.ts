import { useEffect, useState } from "react";
import { readImageFile } from "@/platform/native";
import { formatErrorMessage } from "./error-message";

export function useImageSource(path?: string, url?: string) {
  const [source, setSource] = useState<string | null>(url ?? null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setError(null);
    setSource(url ?? null);
    if (path) {
      setSource(null);
      void readImageFile(path)
        .then((dataUrl) => {
          if (active) setSource(dataUrl);
        })
        .catch((reason: unknown) => {
          if (active) setError(reason instanceof Error ? reason.message : formatErrorMessage(reason));
        });
    }
    return () => {
      active = false;
    };
  }, [path, url]);

  return { source, error };
}
