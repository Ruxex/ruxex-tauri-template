import { useSearchParams } from "react-router-dom";

import { NewChatComposer } from "@/components/c-pattern/chat/NewChatComposer";

export function HomePage() {
  const [searchParams] = useSearchParams();
  return <NewChatComposer projectId={searchParams.get("projectId") ?? undefined} />;
}
