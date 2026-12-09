import { describe, expect, it } from "vitest";

import { buildApprovalScope } from "@/components/c-pattern/approvals/approval-model";
import { availableSubmissionModes } from "@/components/b-control/conversation/composer-model";
import { DEFAULT_UI_PREFERENCES, updateUiPreferences } from "@/app/ui-preferences";

describe("settings and composer selectors", () => {
  it("only exposes steer and queue while a turn is active", () => {
    expect(availableSubmissionModes(null)).toEqual(["send"]);
    expect(availableSubmissionModes("turn-1")).toEqual(["send", "steer", "queue"]);
  });

  it("keeps approval scope tied to the server request", () => {
    expect(
      buildApprovalScope({
        method: "item/commandExecution/requestApproval",
        id: 7,
        params: {
          threadId: "thread-1",
          turnId: "turn-1",
          itemId: "item-1",
          command: "pnpm check",
          cwd: "/workspace",
        },
      } as never),
    ).toEqual({
      command: "pnpm check",
      cwd: "/workspace",
      itemId: "item-1",
      threadId: "thread-1",
      turnId: "turn-1",
    });
  });

  it("updates only presentation preferences locally", () => {
    expect(
      updateUiPreferences(DEFAULT_UI_PREFERENCES, {
        chatFontSize: 24,
        chatFontFamily: "Inter",
        theme: { accentColor: "violet", preset: "ruxex-dark" },
        uiFontSize: 12,
        uiFontFamily: "Inter",
      }),
    ).toMatchObject({
      chatFontSize: 24,
      chatFontFamily: "Inter",
      theme: { accentColor: "violet", preset: "ruxex-dark" },
      uiFontSize: 12,
      uiFontFamily: "Inter",
      version: DEFAULT_UI_PREFERENCES.version,
    });
  });
});
