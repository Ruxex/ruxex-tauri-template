import { useEffect, useId, useRef, useState } from "react";

import { requestAppServerMethod } from "@/app-server/api";
import type { FuzzyFileSearchResult } from "@/protocol";

const SEARCH_DEBOUNCE_MS = 120;

type FileMentionSearchState = {
  files: FuzzyFileSearchResult[];
  isLoading: boolean;
  error: Error | null;
};

const emptyState: FileMentionSearchState = {
  files: [],
  isLoading: false,
  error: null,
};

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

export function useFileMentionSearch(
  root: string | null,
  query: string | null,
): FileMentionSearchState {
  const id = useId();
  const cancellationToken = useRef(`file-mention-${id}`);
  const generation = useRef(0);
  const [state, setState] = useState<FileMentionSearchState>(emptyState);

  useEffect(() => {
    const currentGeneration = ++generation.current;
    const normalizedQuery = query?.trim() ?? "";
    if (!root || !normalizedQuery) {
      setState(emptyState);
      return;
    }

    setState((current) => ({ ...current, isLoading: true, error: null }));
    const timeout = window.setTimeout(() => {
      void requestAppServerMethod("fuzzyFileSearch", {
        query: normalizedQuery,
        roots: [root],
        cancellationToken: cancellationToken.current,
      })
        .then(({ response }) => {
          if (generation.current !== currentGeneration) return;
          setState({ files: response.files, isLoading: false, error: null });
        })
        .catch((error: unknown) => {
          if (generation.current !== currentGeneration) return;
          setState({ files: [], isLoading: false, error: toError(error) });
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timeout);
      if (generation.current === currentGeneration) generation.current += 1;
      void requestAppServerMethod("fuzzyFileSearch", {
        query: "",
        roots: [root],
        cancellationToken: cancellationToken.current,
      }).catch(() => undefined);
    };
  }, [query, root]);

  return state;
}
