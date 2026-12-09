import { useEffect, useState } from "react";
import { useThreadSearch } from "@/app-server/hooks";
import { ChatSearchBoxView } from "./ChatSearchBoxView";

type ChatSearchBoxProps = {
  initialSearchTerm?: string;
  onSelect: (threadId: string) => void;
};

const SEARCH_DEBOUNCE_MS = 400;

export function ChatSearchBox({ initialSearchTerm = "", onSelect }: ChatSearchBoxProps) {
  const [searchTerm, setSearchTerm] = useState(initialSearchTerm);
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState(initialSearchTerm);
  const results = useThreadSearch(debouncedSearchTerm, { archived: false, limit: 8 });
  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedSearchTerm(searchTerm), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timeout);
  }, [searchTerm]);
  return (
    <ChatSearchBoxView
      searchTerm={searchTerm}
      debouncedSearchTerm={debouncedSearchTerm}
      onSearchTermChange={setSearchTerm}
      results={results}
      onSelect={onSelect}
    />
  );
}
