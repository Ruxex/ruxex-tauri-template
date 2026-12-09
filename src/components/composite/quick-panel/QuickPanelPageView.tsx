import type { ChangeEvent, RefObject } from "react";
import { useTranslation } from "react-i18next";
import { AppUiError, formatErrorMessage } from "@/app/error-message";

type QuickPanelPageViewProps = {
  assistantName?: string;
  message: string;
  onMessageChange: (message: string) => void;
  imageFile: File | null;
  audioUrl: string | null;
  isRecording: boolean;
  isCapturing: boolean;
  isPending: boolean;
  error: Error | string | null;
  imageInput: RefObject<HTMLInputElement | null>;
  onImageChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onCapture: () => void;
  onRecord: () => void;
  onStopRecording: () => void;
  onSubmit: () => void;
};

export function QuickPanelPageView({
  assistantName,
  message,
  onMessageChange,
  imageFile,
  audioUrl,
  isRecording,
  isCapturing,
  isPending,
  error,
  imageInput,
  onImageChange,
  onCapture,
  onRecord,
  onStopRecording,
  onSubmit,
}: QuickPanelPageViewProps) {
  const { t } = useTranslation("quickPanel");
  return (
    <main className="min-h-screen bg-base-200 p-4">
      <section className="mx-auto max-w-xl rounded-box border border-base-300 bg-base-100 p-4 shadow-lg">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h1 className="text-lg font-semibold">{t("windowTitle")}</h1>
          <span className="text-xs text-base-content/60">{assistantName ?? t("common:brandName")}</span>
        </div>
        <textarea
          aria-label={t("windowTitle")}
          className="textarea textarea-bordered min-h-24 w-full resize-none"
          disabled={isPending}
          onChange={(event) => onMessageChange(event.target.value)}
          placeholder={t("placeholder")}
          value={message}
        />
        <input
          accept="image/*"
          aria-label={t("imageAttachment")}
          className="hidden"
          onChange={onImageChange}
          ref={imageInput}
          type="file"
        />
        {(imageFile || audioUrl) && (
          <p className="mt-2 text-xs text-base-content/70">
            {t(imageFile && audioUrl ? "imageAndAudioAttached" : imageFile ? "imageAttached" : "audioRecorded")}
          </p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            aria-label={t(isCapturing ? "capturing" : "captureScreen")}
            className="btn btn-ghost btn-sm"
            disabled={isCapturing}
            onClick={() => void onCapture()}
            type="button"
          >
            {t(isCapturing ? "capturing" : "captureScreen")}
          </button>
          <button
            aria-label={t("attachImage")}
            className="btn btn-ghost btn-sm"
            onClick={() => imageInput.current?.click()}
            type="button"
          >
            {t("attachImage")}
          </button>
          {isRecording ? (
            <button
              aria-label={t("stopRecording")}
              className="btn btn-warning btn-sm"
              onClick={onStopRecording}
              type="button"
            >
              {t("stopRecording")}
            </button>
          ) : (
            <button
              aria-label={t("recordAudio")}
              className="btn btn-ghost btn-sm"
              onClick={() => void onRecord()}
              type="button"
            >
              {t("recordAudio")}
            </button>
          )}
          <button
            aria-label={isPending ? t("sending") : t("send")}
            className="btn btn-primary btn-sm ml-auto"
            disabled={isPending || (!message.trim() && !imageFile && !audioUrl)}
            onClick={() => void onSubmit()}
            type="button"
          >
            {isPending ? t("sending") : t("send")}
          </button>
        </div>
        {error && (
          <p className="mt-2 text-sm text-error" role="alert">
            {typeof error === "string"
              ? t(`errors.${error}`)
              : error instanceof AppUiError
                ? formatErrorMessage(error)
                : error.message}
          </p>
        )}
      </section>
    </main>
  );
}
