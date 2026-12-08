import { useState } from "react";
import { useMcpOauthLogin } from "@/app-server/hooks";
import type { v2 } from "@/protocol";
import { openBrowserWindow } from "@/platform/native";

export function useMcpOAuthLoginAction({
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
  const oauthLogin = useMcpOauthLogin();
  const [error, setError] = useState<
    { key: "oauthAuthorizationUrlIsInvalid" | "unableToStartMcpLogin" } | { details: string } | null
  >(null);
  const canLogin =
    available || runtimeStatus === "authenticationRequired" || authStatus === "notLoggedIn" || authStatus === "oAuth";

  async function connectMcpServer() {
    setError(null);
    try {
      const response = await oauthLogin.mutateAsync({ name });
      let authorizationUrl: URL;
      try {
        authorizationUrl = new URL(response.authorizationUrl);
      } catch {
        setError({ key: "oauthAuthorizationUrlIsInvalid" });
        return;
      }
      if (authorizationUrl.protocol !== "https:" && authorizationUrl.protocol !== "http:") {
        setError({ key: "oauthAuthorizationUrlIsInvalid" });
        return;
      }
      await openBrowserWindow(response.authorizationUrl);
    } catch (loginError) {
      setError(loginError instanceof Error ? { details: loginError.message } : { key: "unableToStartMcpLogin" });
    }
  }

  return { canLogin, isPending: oauthLogin.isPending, error, connectMcpServer };
}
