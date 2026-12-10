import { CheckIcon, ExclamationTriangleIcon, XMarkIcon } from "@heroicons/react/16/solid";
import { QuestionMarkCircleIcon, ServerIcon, ShieldCheckIcon } from "@heroicons/react/20/solid";
import { useTranslation } from "react-i18next";
import { i18n } from "@/app/i18n";

import type { PendingServerRequest } from "@/app-server/event-reducer";
import type { v2 } from "@/protocol";
import { StateBadge } from "@/components/a-element/common/StateBadge";
import { ServerRequestInputForm } from "@/components/b-control/approvals/ServerRequestInputForm";
import {
  type ApprovalDecision,
  buildApprovalResponse,
  buildMcpElicitationResponse,
  buildPermissionsApprovalResponse,
  buildUserInputResponse,
  canResolvePendingRequest,
  isPermissionsApproval,
  isRequestActionable,
} from "./approval-model";

type ServerRequestCardProps = {
  pending: PendingServerRequest;
  connected: boolean;
  onResolve: (result: unknown) => Promise<void>;
  onReject: (message: string) => Promise<void>;
  sourceLabel?: string;
};

export function ServerRequestCard({ pending, connected, onResolve, onReject, sourceLabel }: ServerRequestCardProps) {
  const { t } = useTranslation("approvals");
  const request = pending.request;
  const actionable = canResolvePendingRequest(pending, connected);
  const isUserInput = request.method === "item/tool/requestUserInput";
  const isMcpElicitation = request.method === "mcpServer/elicitation/request";
  const isPermissionsRequest = isPermissionsApproval(request);
  const requestParams = request.params as {
    command?: string | null;
    questions?: v2.ToolRequestUserInputQuestion[];
  };
  const permissionParams = isPermissionsRequest ? (request.params as v2.PermissionsRequestApprovalParams) : null;
  const permissionSummary = permissionParams ? buildPermissionSummary(permissionParams) : [];
  const mcpParams = isMcpElicitation
    ? (request.params as {
        mode?: string;
        _meta?: unknown;
        serverName: string;
      })
    : null;
  const mcpMeta = (mcpParams?._meta ?? null) as {
    ruxex_approval_kind?: string;
    tool_title?: string;
    tool_description?: string;
    tool_params_display?: Array<{
      name: string;
      displayName: string;
      value: unknown;
    }>;
  } | null;
  const isMcpToolApproval = mcpParams?.mode === "form" && mcpMeta?.ruxex_approval_kind === "mcp_tool_call";
  const title = isPermissionsRequest
    ? t("permissionRequested")
    : isMcpToolApproval
      ? t("mCPApprovalRequested")
      : isUserInput
        ? t("inputRequested")
        : request.method.includes("requestApproval")
          ? t("approvalRequested")
          : t("serverRequest");
  const RequestIcon = isMcpToolApproval
    ? ShieldCheckIcon
    : isUserInput
      ? QuestionMarkCircleIcon
      : request.method.includes("requestApproval")
        ? ShieldCheckIcon
        : ServerIcon;

  async function resolve(decision: ApprovalDecision) {
    if (isPermissionsRequest) {
      const permissionDecision = decision === "decline" ? "decline" : "accept";
      const permissionResult = buildPermissionsApprovalResponse(
        request,
        permissionDecision,
        decision === "acceptForSession" ? "session" : "turn",
      );
      if (permissionResult) {
        await onResolve(permissionResult);
      }
      return;
    }

    const result = buildApprovalResponse(request, decision);
    if (result) {
      await onResolve(result);
    }
  }

  async function submitInput(answerPayload: Record<string, { answers: string[] }>) {
    const questions = requestParams.questions ?? [];
    const result = questions.length > 0 ? buildUserInputResponse(request, answerPayload) : null;
    if (result) {
      await onResolve(result);
    }
  }

  async function resolveMcp(action: "accept" | "cancel") {
    const result = buildMcpElicitationResponse(request, action);
    if (result) {
      await onResolve(result);
    }
  }

  return (
    <article className="card border border-warning/50 bg-base-100 shadow-sm">
      <div className="card-body gap-3 p-4">
        <div>
          {sourceLabel && (
            <p className="mb-1 text-xs text-base-content/60">{t("requestedBySubagent", { name: sourceLabel })}</p>
          )}
          <h2 className="card-title text-base">
            <RequestIcon aria-hidden="true" className="size-5" />
            {title}
          </h2>
          {requestParams.command && (
            <code className="mt-2 block max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded bg-base-200 p-2 text-sm">
              {requestParams.command}
            </code>
          )}
          {isMcpToolApproval && mcpParams && (
            <div className="mt-2 space-y-2 text-sm">
              <p>{mcpParams.serverName}</p>
              {mcpMeta?.tool_title && <p>{mcpMeta.tool_title}</p>}
              {mcpMeta?.tool_description && <p className="text-base-content/60">{mcpMeta.tool_description}</p>}
              {mcpMeta?.tool_params_display?.map((parameter) => (
                <div className="flex gap-2" key={parameter.name}>
                  <span className="font-medium">{parameter.displayName}</span>
                  <code>{formatValue(parameter.value)}</code>
                </div>
              ))}
            </div>
          )}
          {permissionParams && (
            <section
              aria-label={t("requestedAccess")}
              className="mt-3 rounded-box border border-warning/30 bg-warning/5 p-4 text-sm"
            >
              <h3 className="font-semibold">{t("requestedAccess")}</h3>
              {permissionParams.reason && <p className="mt-2 text-base-content/80">{permissionParams.reason}</p>}
              <ul className="mt-3 space-y-2">
                {permissionSummary.map((item) => (
                  <li className="min-w-0 break-all" key={item}>
                    {item}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {isUserInput && (
            <ServerRequestInputForm
              disabled={!actionable}
              onSubmit={(answers) => void submitInput(answers)}
              questions={requestParams.questions ?? []}
            />
          )}
          {!isRequestActionable(request) && (
            <p className="mt-2 text-sm text-error">{t("malformedOrUnsupportedRequestPayload")}</p>
          )}
          {!connected && (
            <div className="mt-2">
              <StateBadge tone="warning">{t("disconnected")}</StateBadge>
            </div>
          )}
        </div>
        {!isUserInput && (
          <div className={permissionParams ? "card-actions flex-col items-stretch gap-2" : "card-actions justify-end"}>
            {actionable && !isUserInput && request.method.includes("requestApproval") && (
              <>
                <button
                  aria-label={t("approveOnce")}
                  className={`btn btn-success btn-sm gap-1 ${permissionParams ? "w-full justify-start" : ""}`}
                  type="button"
                  onClick={() => void resolve("accept")}
                >
                  <CheckIcon aria-hidden="true" className="size-4" />
                  {t("approveOnce")}
                </button>
                <button
                  aria-label={t("approveInThisChat")}
                  className={`btn btn-success btn-sm btn-outline gap-1 ${
                    permissionParams ? "w-full justify-start" : ""
                  }`}
                  type="button"
                  onClick={() => void resolve("acceptForSession")}
                >
                  <CheckIcon aria-hidden="true" className="size-4" />
                  {t("approveInThisChat")}
                </button>
                <button
                  aria-label={t("reject")}
                  className={`btn btn-error btn-sm btn-outline gap-1 ${permissionParams ? "w-full justify-start" : ""}`}
                  type="button"
                  onClick={() => void resolve("decline")}
                >
                  <XMarkIcon aria-hidden="true" className="size-4" />
                  {t("reject")}
                </button>
              </>
            )}
            {actionable && isMcpToolApproval && (
              <>
                <button
                  aria-label={t("allow")}
                  className="btn btn-success btn-sm gap-1"
                  type="button"
                  onClick={() => void resolveMcp("accept")}
                >
                  <CheckIcon aria-hidden="true" className="size-4" />
                  {t("allow")}
                </button>
                <button
                  aria-label={t("cancel")}
                  className="btn btn-error btn-sm btn-outline gap-1"
                  type="button"
                  onClick={() => void resolveMcp("cancel")}
                >
                  <XMarkIcon aria-hidden="true" className="size-4" />
                  {t("cancel")}
                </button>
              </>
            )}
            {actionable && !isUserInput && !isMcpToolApproval && !request.method.includes("requestApproval") && (
              <button
                aria-label={t("reject")}
                className="btn btn-error btn-sm btn-outline gap-1"
                type="button"
                onClick={() => void onReject("Unsupported server request")}
              >
                <ExclamationTriangleIcon aria-hidden="true" className="size-4" />
                {t("reject")}
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

function buildPermissionSummary(params: v2.PermissionsRequestApprovalParams): string[] {
  const items: string[] = [];
  const fileSystemItems = new Set<string>();

  function addFileSystemItem(access: string, path: string): void {
    const key = `${access.toLowerCase()}:${path}`;
    if (fileSystemItems.has(key)) return;
    fileSystemItems.add(key);
    items.push(
      access.toLowerCase() === "read"
        ? i18n.t("approvals:readPath", { path })
        : access.toLowerCase() === "write"
          ? i18n.t("approvals:writePath", { path })
          : i18n.t("approvals:accessPath", {
              access: access.charAt(0).toUpperCase() + access.slice(1),
              path,
            }),
    );
  }

  if (params.permissions.network) {
    items.push(
      params.permissions.network.enabled === true
        ? i18n.t("approvals:networkAccess")
        : i18n.t("approvals:networkAccessRequested"),
    );
  }

  const fileSystem = params.permissions.fileSystem;
  fileSystem?.read?.forEach((path) => {
    addFileSystemItem("read", path);
  });
  fileSystem?.write?.forEach((path) => {
    addFileSystemItem("write", path);
  });
  fileSystem?.entries?.forEach((entry) => {
    addFileSystemItem(entry.access, formatValue(entry.path));
  });

  return items.length > 0 ? items : [i18n.t("approvals:specificAccessRequested")];
}

function formatValue(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "object" && value !== null && "type" in value) {
    const typedValue = value as { type?: unknown; path?: unknown };
    if (typedValue.type === "path" && typeof typedValue.path === "string") {
      return typedValue.path;
    }
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
