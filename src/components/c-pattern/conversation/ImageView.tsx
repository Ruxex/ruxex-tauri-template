import { useTranslation } from "react-i18next";
import { useState } from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "@heroicons/react/24/outline";

import { useImageSource } from "@/app/useImageSource";
import { DialogShell } from "@/components/b-control/common/DialogShell";

type ImageSource = { id?: string; path?: string; url?: string };

function Image({ path, url, thumbnail = false }: ImageSource & { thumbnail?: boolean }) {
  const { t } = useTranslation("conversation");
  const { source, error } = useImageSource(path, url);

  if (!path && (!url || !(url.startsWith("data:image/") || url.startsWith("https://")))) {
    return <span className="text-sm text-error">{t("thisImageSourceIsNotAllowed")}</span>;
  }
  if (error) return <span className="text-sm text-error">{error}</span>;
  if (!source) return <span aria-label={t("loadingImage")} className="loading loading-spinner" role="status" />;
  return (
    <img
      alt={t("screenshotFromTheAppServer")}
      className={
        thumbnail
          ? "h-24 w-32 object-contain"
          : "mx-auto block h-auto max-h-[calc(96dvh-10rem)] w-full max-w-full object-contain"
      }
      src={source}
    />
  );
}

export function ImageGallery({ images }: { images: ImageSource[] }) {
  const { t } = useTranslation("conversation");
  const [selected, setSelected] = useState<number | null>(null);
  const current = selected === null ? undefined : images[selected];
  return (
    <>
      <div className="my-3 flex max-w-full gap-2 overflow-x-auto pb-1">
        {images.map((image, index) => (
          <button
            aria-label={t("openImagePreview")}
            className="shrink-0 overflow-hidden rounded-box border border-base-300 bg-base-200 focus-visible:outline-2 focus-visible:outline-primary"
            key={image.id ?? image.path ?? image.url}
            onClick={() => setSelected(index)}
            type="button"
          >
            <Image {...image} thumbnail />
          </button>
        ))}
      </div>
      <DialogShell
        open={current !== undefined}
        onClose={() => setSelected(null)}
        title={<span className="sr-only">{t("imagePreview")}</span>}
        wide
      >
        {current && (
          <div className="group relative flex min-h-0 items-center justify-center">
            <Image {...current} />
            {selected !== null && images.length > 1 && (
              <>
                <button
                  aria-label={t("previous")}
                  className="btn btn-circle btn-sm absolute left-2 top-1/2 -translate-y-1/2 opacity-0 shadow-md group-hover:opacity-100 group-focus-within:opacity-100 sm:left-4 sm:btn-md"
                  disabled={selected === 0}
                  onClick={() => setSelected(selected - 1)}
                  type="button"
                >
                  <ChevronLeftIcon aria-hidden="true" className="size-5" />
                </button>
                <button
                  aria-label={t("next")}
                  className="btn btn-circle btn-sm absolute right-2 top-1/2 -translate-y-1/2 opacity-0 shadow-md group-hover:opacity-100 group-focus-within:opacity-100 sm:right-4 sm:btn-md"
                  disabled={selected === images.length - 1}
                  onClick={() => setSelected(selected + 1)}
                  type="button"
                >
                  <ChevronRightIcon aria-hidden="true" className="size-5" />
                </button>
              </>
            )}
          </div>
        )}
        {selected !== null && images.length > 1 && (
          <div className="mt-3 flex items-center justify-center gap-3">
            <button
              className="btn btn-sm btn-ghost"
              disabled={selected === 0}
              onClick={() => setSelected(selected - 1)}
              type="button"
            >
              {t("previous")}
            </button>
            <span className="text-sm text-base-content/70">
              {selected + 1} / {images.length}
            </span>
            <button
              className="btn btn-sm btn-ghost"
              disabled={selected === images.length - 1}
              onClick={() => setSelected(selected + 1)}
              type="button"
            >
              {t("next")}
            </button>
          </div>
        )}
      </DialogShell>
    </>
  );
}

export function ImageView(props: ImageSource) {
  return <ImageGallery images={[props]} />;
}
