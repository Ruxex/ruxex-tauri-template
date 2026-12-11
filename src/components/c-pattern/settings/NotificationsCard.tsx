import { PlayIcon, StopIcon } from "@heroicons/react/16/solid";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BellIcon } from "@heroicons/react/20/solid";

import handDrumUrl from "../../../../src-tauri/resources/notification-hand-drum.wav?url";
import {
  DEFAULT_UI_NOTIFICATION_VOLUME,
  UI_NOTIFICATION_SOUND_OPTIONS,
  UI_NOTIFICATION_VOLUME_MAX,
  UI_NOTIFICATION_VOLUME_MIN,
  type UiNotificationSound,
} from "@/app/ui-preferences";
import notificationSoundUrl from "../../../../src-tauri/resources/notification-new-notification-051.wav?url";
import { FormFieldRow } from "@/components/a-element/common/FormFieldRow";
import { SettingsPanel } from "../../a-element/settings/SettingsPanel";

export function NotificationsCard({
  enabled,
  onEnabledChange,
  sound,
  onSoundChange,
  volume = DEFAULT_UI_NOTIFICATION_VOLUME,
  onVolumeChange,
}: {
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
  sound: UiNotificationSound;
  onSoundChange: (sound: UiNotificationSound) => void;
  volume?: number;
  onVolumeChange?: (volume: number) => void;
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

    const audio = new Audio(sound === "signature-hand-drum" ? handDrumUrl : notificationSoundUrl);
    audio.volume = volume / 100;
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
          <div className="flex w-full max-w-sm min-w-0 items-center justify-self-end gap-2 max-sm:max-w-none">
            <select
              className="select select-bordered select-sm min-w-0 flex-1"
              id="settings-notification-sound"
              value={sound}
              onChange={(event) => {
                audioRef.current?.pause();
                audioRef.current = null;
                setIsPlaying(false);
                onSoundChange(event.target.value as UiNotificationSound);
              }}
            >
              {UI_NOTIFICATION_SOUND_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(`settings:notificationSounds.${option.value}`)}
                </option>
              ))}
            </select>
            <button
              aria-label={t(isPlaying ? "settings:notificationSounds.stop" : "settings:notificationSounds.play")}
              className="btn btn-ghost btn-sm btn-square shrink-0"
              onClick={togglePreview}
              type="button"
            >
              {isPlaying ? (
                <StopIcon aria-hidden="true" className="size-4" />
              ) : (
                <PlayIcon aria-hidden="true" className="size-4" />
              )}
            </button>
          </div>
        </FormFieldRow>
        <FormFieldRow controlId="settings-notification-volume" label={t("settings:notificationVolume")}>
          <div className="flex min-w-0 items-center justify-self-end gap-3 max-sm:max-w-none">
            <input
              aria-valuetext={`${volume}%`}
              className="range range-primary range-xs w-40 max-sm:w-32"
              id="settings-notification-volume"
              max={UI_NOTIFICATION_VOLUME_MAX}
              min={UI_NOTIFICATION_VOLUME_MIN}
              onChange={(event) => {
                const nextVolume = Number(event.target.value);
                if (audioRef.current) {
                  audioRef.current.volume = nextVolume / 100;
                }
                onVolumeChange?.(nextVolume);
              }}
              step={1}
              type="range"
              value={volume}
            />
            <output
              aria-hidden="true"
              className="w-10 text-right tabular-nums text-base-content/70"
              htmlFor="settings-notification-volume"
            >
              {volume}%
            </output>
          </div>
        </FormFieldRow>
      </div>
    </SettingsPanel>
  );
}
