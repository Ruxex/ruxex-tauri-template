import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BellIcon, PlayIcon, StopIcon } from "@heroicons/react/24/outline";

import notificationSoundUrl from "../../../../src-tauri/resources/notification-new-notification-051.wav?url";
import { FormFieldRow } from "@/components/base/common/FormFieldRow";
import { SettingsPanel } from "./SettingsPanel";

export function NotificationsCard({
  enabled,
  onEnabledChange,
}: {
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
}) {
  const { t } = useTranslation("settings");
  const [isPlaying, setIsPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(
    () => () => {
      audioRef.current?.pause();
      audioRef.current = null;
    },
    [],
  );

  function togglePreview() {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
      setIsPlaying(false);
      return;
    }

    const audio = new Audio(notificationSoundUrl);
    audioRef.current = audio;
    audio.onplay = () => setIsPlaying(true);
    audio.onended = () => {
      if (audioRef.current === audio) {
        audioRef.current = null;
        setIsPlaying(false);
      }
    };
    audio.onerror = () => {
      if (audioRef.current === audio) {
        audioRef.current = null;
        setIsPlaying(false);
      }
    };
    void audio.play().catch(() => {
      if (audioRef.current === audio) {
        audioRef.current = null;
        setIsPlaying(false);
      }
    });
  }

  return (
    <SettingsPanel icon={BellIcon} title={t("settings:notifications")}>
      <div className="text-sm">
        <FormFieldRow controlId="settings-desktop-notifications" label={t("settings:desktopNotifications")}>
          <input
            aria-label={t("settings:desktopNotifications")}
            className="toggle justify-self-end"
            checked={enabled}
            id="settings-desktop-notifications"
            onChange={(event) => onEnabledChange(event.target.checked)}
            type="checkbox"
          />
        </FormFieldRow>
        <FormFieldRow controlId="settings-notification-sound" label={t("settings:notificationSound")}>
          <div className="flex min-w-0 items-center justify-self-end gap-2 max-sm:max-w-none">
            <span className="min-w-0 truncate text-base-content/80">
              {t("settings:notificationSounds.universfield-notification")}
            </span>
            <button
              aria-label={t(isPlaying ? "settings:notificationSounds.stop" : "settings:notificationSounds.play")}
              className="btn btn-ghost btn-sm shrink-0"
              id="settings-notification-sound"
              onClick={togglePreview}
              type="button"
            >
              {isPlaying ? (
                <StopIcon aria-hidden="true" className="size-4" />
              ) : (
                <PlayIcon aria-hidden="true" className="size-4" />
              )}
              <span>{t(isPlaying ? "settings:notificationSounds.stop" : "settings:notificationSounds.play")}</span>
            </button>
          </div>
        </FormFieldRow>
      </div>
    </SettingsPanel>
  );
}
