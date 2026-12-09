import type { Story } from "@ruxex/component-catalog";
import { useRef, useState } from "react";
import { QuickPanelPageView } from "./QuickPanelPageView";

export default { title: "Composite / Quick Panel / Quick Panel Page" };

function Example({
  initialMessage = "",
  pending = false,
  initialError = null,
}: {
  initialMessage?: string;
  pending?: boolean;
  initialError?: string | null;
}) {
  const [message, setMessage] = useState(initialMessage);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const imageInput = useRef<HTMLInputElement>(null);
  return (
    <QuickPanelPageView
      message={message}
      onMessageChange={setMessage}
      imageFile={imageFile}
      audioUrl={audioUrl}
      isRecording={isRecording}
      isCapturing={false}
      isPending={pending}
      error={initialError}
      imageInput={imageInput}
      onImageChange={(event) => setImageFile(event.target.files?.[0] ?? null)}
      onCapture={() => setImageFile(new File([], "sample.png", { type: "image/png" }))}
      onRecord={() => setIsRecording(true)}
      onStopRecording={() => {
        setIsRecording(false);
        setAudioUrl("sample-audio");
      }}
      onSubmit={() => {
        setMessage("");
        setImageFile(null);
        setAudioUrl(null);
      }}
    />
  );
}

export const Empty: Story = () => <Example />;
export const WithMessage: Story = () => <Example initialMessage="Summarize the current work." />;
export const Sending: Story = () => <Example initialMessage="Summarize the current work." pending />;
export const ErrorState: Story = () => (
  <Example initialMessage="Summarize the current work." initialError="sendFailed" />
);
