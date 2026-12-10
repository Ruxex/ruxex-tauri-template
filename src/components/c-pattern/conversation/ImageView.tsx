import { useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import { ChevronLeftIcon, ChevronRightIcon, XMarkIcon } from "@heroicons/react/24/outline";

import { useImageSource } from "@/app/useImageSource";
import { LoadingRegion, LoadingState } from "@/components/a-element/common/AsyncState";
import { DialogShell } from "@/components/b-control/common/DialogShell";

type ImageSource = { id?: string; path?: string; url?: string };

function Image({ path, url, thumbnail = false }: ImageSource & { thumbnail?: boolean }) {
  const { t } = useTranslation("conversation");
  const { source, error } = useImageSource(path, url);
  const [intrinsicSize, setIntrinsicSize] = useState<{ width: number; height: number } | null>(null);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    if (thumbnail) return;
    const updateViewportSize = () => {
      setViewportSize({
        width: document.documentElement.clientWidth || window.innerWidth,
        height: document.documentElement.clientHeight || window.innerHeight,
      });
    };
    updateViewportSize();
    window.addEventListener("resize", updateViewportSize);
    return () => window.removeEventListener("resize", updateViewportSize);
  }, [thumbnail]);

  const previewSize = intrinsicSize && viewportSize
    ? (() => {
        const scale = Math.min(
          (viewportSize.width * 0.9) / intrinsicSize.width,
          (viewportSize.height * 0.9) / intrinsicSize.height,
        );
        return { width: intrinsicSize.width * scale, height: intrinsicSize.height * scale };
      })()
    : undefined;

  if (!path && (!url || !(url.startsWith("data:image/") || url.startsWith("https://")))) {
    return <span className="text-sm text-error">{t("thisImageSourceIsNotAllowed")}</span>;
  }
  if (error) return <span className="text-sm text-error">{error}</span>;
  if (!source) {
    return thumbnail ? (
      <div aria-label={t("loadingImage")} className="flex h-24 w-32 items-center justify-center" role="status">
        <LoadingState size="sm" />
      </div>
    ) : (
      <LoadingRegion label={t("loadingImage")} />
    );
  }
  return (
    <img
      alt={t("screenshotFromTheAppServer")}
      className={
        thumbnail
          ? "h-24 w-32 object-contain"
          : "mx-auto block h-auto max-h-[90dvh] w-auto max-w-[90dvw] object-contain"
      }
      onLoad={
        thumbnail
          ? undefined
          : (event) => {
              setIntrinsicSize({
                width: event.currentTarget.naturalWidth,
                height: event.currentTarget.naturalHeight,
              });
            }
      }
      src={source}
      style={previewSize}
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
        title={t("imagePreview")}
        bare
      >
        {current && (
          <div className="group relative flex max-h-[90dvh] max-w-[90dvw] items-center justify-center">
            <Image {...current} key={selected} />
            <button
              aria-label={t("common:closeDialog")}
              className="btn btn-circle btn-sm absolute right-2 top-2 z-10 border-white/20 bg-black/60 text-white opacity-0 shadow-md group-hover:opacity-100 group-focus-within:opacity-100"
              onClick={() => setSelected(null)}
              type="button"
            >
              <XMarkIcon aria-hidden="true" className="size-5" />
            </button>
            {selected !== null && images.length > 1 && (
              <>
                <button
                  aria-label={t("previous")}
                  className="btn btn-ghost absolute left-0 top-1/2 z-10 h-2/3 w-16 min-h-0 -translate-y-1/2 rounded-md bg-black/30 p-0 text-white opacity-0 shadow-md group-hover:opacity-100 group-focus-within:opacity-100 hover:bg-black/60 sm:w-20"
                  disabled={selected === 0}
                  onClick={() => setSelected(selected - 1)}
                  type="button"
                >
                  <ChevronLeftIcon aria-hidden="true" className="size-5" />
                </button>
                <button
                  aria-label={t("next")}
                  className="btn btn-ghost absolute right-0 top-1/2 z-10 h-2/3 w-16 min-h-0 -translate-y-1/2 rounded-md bg-black/30 p-0 text-white opacity-0 shadow-md group-hover:opacity-100 group-focus-within:opacity-100 hover:bg-black/60 sm:w-20"
                  disabled={selected === images.length - 1}
                  onClick={() => setSelected(selected + 1)}
                  type="button"
                >
                  <ChevronRightIcon aria-hidden="true" className="size-5" />
                </button>
              </>
            )}
            {selected !== null && images.length > 1 && (
              <span className="pointer-events-none absolute left-2 top-2 z-10 rounded-full bg-black/60 px-2 py-1 text-xs font-medium text-white opacity-0 shadow-md group-hover:opacity-100 group-focus-within:opacity-100">
                {selected + 1} / {images.length}
              </span>
            )}
          </div>
        )}
      </DialogShell>
    </>
  );
}

export function ImageView(props: ImageSource) {
  return <ImageGallery images={[props]} />;
}
