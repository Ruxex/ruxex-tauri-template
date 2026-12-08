import { useMcpOAuthLoginAction } from "@/app/useMcpOAuthLoginAction";
import type { v2 } from "@/protocol";
import { McpOAuthLoginActionView } from "./McpOAuthLoginActionView";

export function McpOAuthLoginAction({
  name,
  authStatus,
  runtimeStatus,
  available = false,
}: {
  name: string;
  authStatus?: v2.McpServerStatus["authStatus"];
  runtimeStatus?: v2.McpServerStatus["runtimeStatus"];
  available?: boolean;
}) {
  const state = useMcpOAuthLoginAction({ name, authStatus, runtimeStatus, available });
  return <McpOAuthLoginActionView name={name} {...state} />;
}
