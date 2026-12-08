// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NotificationsCard } from "./NotificationsCard";

describe("NotificationsCard", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("notifies the caller when desktop notifications are switched off", () => {
    const onEnabledChange = vi.fn();
    render(
      <NotificationsCard
        enabled
        onEnabledChange={onEnabledChange}
        sound="universfield-notification"
        onSoundChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Desktop notifications" }));
    expect(onEnabledChange).toHaveBeenCalledWith(false);
  });

  it("stops the preview when the chosen sound changes", () => {
    const onSoundChange = vi.fn();
    class AudioStub {
      pause = vi.fn();
      play = vi.fn().mockResolvedValue(undefined);
      currentTime = 0;
      onplay: (() => void) | null = null;
      onended = null;
      onerror = null;
    }
    const instances: AudioStub[] = [];
    class CapturedAudio extends AudioStub {
      constructor() {
        super();
        instances.push(this);
      }
    }
    vi.stubGlobal("Audio", CapturedAudio);
    render(
      <NotificationsCard
        enabled
        onEnabledChange={vi.fn()}
        sound="universfield-notification"
        onSoundChange={onSoundChange}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Play preview" }));
    const audio = instances[0];
    if (!audio) throw new Error("Audio preview was not created");
    expect(audio.play).toHaveBeenCalledOnce();
    act(() => audio.onplay?.());
    expect(screen.getByRole("button", { name: "Stop preview" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Notification sound"), { target: { value: "signature-hand-drum" } });
    expect(audio.pause).toHaveBeenCalledOnce();
    expect(onSoundChange).toHaveBeenCalledWith("signature-hand-drum");
    expect(screen.getByRole("button", { name: "Play preview" })).toBeTruthy();
  });
});
