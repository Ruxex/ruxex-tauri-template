import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { v2 } from "@/protocol";
import { readImageFile } from "@/platform/native";
import { chooseChatAttachmentPaths, storeChatAttachment } from "@/platform/chat-attachments";

export type ChatAttachment = {
  path: string;
  name: string;
  isImage: boolean;
  previewUrl?: string;
};

export type PreparedChatAttachments = {
  imageInputs: v2.UserInput[];
  attachedFilePaths: string[];
};

function fileName(path: string) {
  return path.split(/[\\/]/).filter(Boolean).at(-1) || path;
}

function isSupportedImage(path: string) {
  return /\.(png|jpe?g|gif|webp)$/i.test(path);
}

export function useChatAttachments() {
  const { t } = useTranslation("common");
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const imageReads = useRef(new Map<string, Promise<string>>());
  const readImage = useCallback((path: string) => {
    let pending = imageReads.current.get(path);
    if (!pending) {
      pending = readImageFile(path);
      imageReads.current.set(path, pending);
    }
    return pending;
  }, []);

  const addFiles = useCallback(
    (paths: string[]) => {
      const uniquePaths = [...new Set(paths)].filter((path) => path.length > 0);
      if (!uniquePaths.length) return;
      setAttachmentError(null);
      setAttachments((current) => {
        const seen = new Set(current.map(({ path }) => path));
        return [
          ...current,
          ...uniquePaths
            .filter((path) => !seen.has(path))
            .map((path) => ({
              path,
              name: fileName(path),
              isImage: isSupportedImage(path),
            })),
        ];
      });
      for (const path of uniquePaths.filter(isSupportedImage)) {
        void readImage(path)
          .then((previewUrl) => {
            setAttachments((current) =>
              current.map((attachment) => (attachment.path === path ? { ...attachment, previewUrl } : attachment)),
            );
          })
          .catch((error: unknown) => {
            setAttachmentError(error instanceof Error ? error.message : t("attachmentReadFailed"));
          });
      }
    },
    [readImage, t],
  );

  const chooseFiles = useCallback(async () => {
    try {
      addFiles(await chooseChatAttachmentPaths());
    } catch (error) {
      setAttachmentError(error instanceof Error ? error.message : t("attachmentReadFailed"));
    }
  }, [addFiles, t]);

  const removeFile = useCallback((path: string) => {
    imageReads.current.delete(path);
    setAttachments((current) => current.filter((attachment) => attachment.path !== path));
    setAttachmentError(null);
  }, []);

  const resetAttachments = useCallback(() => {
    setAttachments([]);
    imageReads.current.clear();
    setAttachmentError(null);
  }, []);

  const prepareInputs = useCallback(
    async (workspace: string | null | undefined): Promise<PreparedChatAttachments> => {
      setAttachmentError(null);
      const selected = attachments;
      const images: v2.UserInput[] = [];
      const paths: string[] = [];
      try {
        for (const attachment of selected) {
          if (attachment.isImage) {
            images.push({ type: "image", url: await readImage(attachment.path) });
          } else {
            if (!workspace?.trim()) {
              throw new Error(t("attachmentWorkspaceUnavailable"));
            }
            paths.push(await storeChatAttachment(workspace, attachment.path));
          }
        }
        return { imageInputs: images, attachedFilePaths: paths };
      } catch (error) {
        setAttachmentError(error instanceof Error ? error.message : t("attachmentReadFailed"));
        throw error;
      }
    },
    [attachments, readImage, t],
  );

  return { attachments, attachmentError, addFiles, chooseFiles, removeFile, resetAttachments, prepareInputs };
}
