import { useTranslation } from "react-i18next";
import type { useMcpOAuthLoginAction } from "@/app/useMcpOAuthLoginAction";

export function McpOAuthLoginActionView({
  name,
  canLogin,
  isPending,
  error,
  connectMcpServer,
}: ReturnType<typeof useMcpOAuthLoginAction> & { name: string }) {
  const { t } = useTranslation("mcp");
  if (!canLogin) return null;

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        aria-label={isPending ? t("startingLogin") : t("authenticateNamed", { name: name })}
        className="btn btn-outline btn-xs"
        disabled={isPending}
        onClick={() => void connectMcpServer()}
        type="button"
      >
        {isPending ? t("startingLogin") : t("authenticate")}
      </button>
      {error && (
        <span className="text-error" role="alert">
          {"key" in error ? t(error.key) : error.details}
        </span>
      )}
    </span>
  );
}
