import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AppUiError } from "@/app/error-message";
import { useBranding } from "@/app/branding-context";
import { useCreateThread, useSendMessage } from "@/app-server/hooks";
import { useQuickPanelWindowTitle } from "@/app/useQuickPanelWindowTitle";
import { closeQuickPanel } from "@/platform/native";
import type { v2 } from "@/protocol";
import { QuickPanelPageView } from "./QuickPanelPageView";

function readBlobDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new AppUiError("audioReadFailed"));
      }
    });
    reader.addEventListener("error", () => reject(reader.error ?? new AppUiError("audioReadFailed")));
    reader.readAsDataURL(blob);
  });
}

function readFileDataUrl(file: File): Promise<string> {
  return readBlobDataUrl(file);
}

export function QuickPanelPage() {
  const branding = useBranding();
  const { t } = useTranslation("quickPanel");
  const windowTitle = t("windowTitle");

  const createThread = useCreateThread();
  const sendMessage = useSendMessage();
  const [message, setMessage] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [error, setError] = useState<Error | string | null>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  useQuickPanelWindowTitle(windowTitle);

  useEffect(() => {
    return () => {
      recorderRef.current?.stop();
      audioStreamRef.current?.getTracks().forEach((track) => {
        track.stop();
      });
    };
  }, []);

  function handleImageChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    if (file && !file.type.startsWith("image/")) {
      setImageFile(null);
      setError("imageOnly");
      event.target.value = "";
      return;
    }
    setImageFile(file);
    setError(null);
  }

  async function captureScreen() {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setError("captureUnavailable");
      return;
    }
    setIsCapturing(true);
    setError(null);
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      const track = stream.getVideoTracks()[0];
      const settings = track.getSettings();
      const canvas = document.createElement("canvas");
      canvas.width = settings.width ?? 1280;
      canvas.height = settings.height ?? 720;
      const video = document.createElement("video");
      video.srcObject = stream;
      video.muted = true;
      await video.play();
      const context = canvas.getContext("2d");
      if (!context) {
        throw new Error("Screen capture is unavailable.");
      }
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL("image/png");
      const response = await fetch(dataUrl);
      const blob = await response.blob();
      setImageFile(new File([blob], "screen-capture.png", { type: "image/png" }));
    } catch {
      setError("captureCancelled");
    } finally {
      stream?.getTracks().forEach((track) => {
        track.stop();
      });
      setIsCapturing(false);
    }
  }

  async function startRecording() {
    if (typeof MediaRecorder === "undefined") {
      setError("audioUnavailable");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("audioUnavailable");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };
      recorder.onstop = () => {
        const blob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        void readBlobDataUrl(blob)
          .then(setAudioUrl)
          .catch(() => setError("audioReadFailed"));
        stream.getTracks().forEach((track) => {
          track.stop();
        });
        audioStreamRef.current = null;
      };
      audioStreamRef.current = stream;
      recorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      setError(null);
    } catch {
      setError("audioCancelled");
    }
  }

  function stopRecording() {
    recorderRef.current?.stop();
    recorderRef.current = null;
    setIsRecording(false);
  }

  async function handleSubmit() {
    const text = message.trim();
    if ((!text && !imageFile && !audioUrl) || createThread.isPending || sendMessage.isPending) {
      return;
    }
    setError(null);
    try {
      const thread = await createThread.mutateAsync({});
      const input: v2.UserInput[] = [];
      if (text) {
        input.push({ type: "text", text, text_elements: [] });
      }
      if (imageFile) {
        input.push({ type: "image", url: await readFileDataUrl(imageFile) });
      }
      if (audioUrl) {
        input.push({ type: "audio", url: audioUrl });
      }
      await sendMessage.mutateAsync({ threadId: thread.thread.id, input });
      await closeQuickPanel();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError : "sendFailed");
    }
  }

  return (
    <QuickPanelPageView
      assistantName={branding?.assistantName}
      message={message}
      onMessageChange={setMessage}
      imageFile={imageFile}
      audioUrl={audioUrl}
      isRecording={isRecording}
      isCapturing={isCapturing}
      isPending={createThread.isPending || sendMessage.isPending}
      error={error}
      imageInput={imageInput}
      onImageChange={handleImageChange}
      onCapture={() => void captureScreen()}
      onRecord={() => void startRecording()}
      onStopRecording={stopRecording}
      onSubmit={() => void handleSubmit()}
    />
  );
}
