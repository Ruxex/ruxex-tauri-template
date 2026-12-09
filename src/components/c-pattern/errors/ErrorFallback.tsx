import { i18n } from "@/app/i18n";

type ErrorFallbackProps = {
  fullScreen?: boolean;
  onGoHome?: () => void;
};

export function ErrorFallback({ fullScreen = false, onGoHome }: ErrorFallbackProps) {
  const translate = (key: string) => i18n.t(key, { ns: "errors" });

  return (
    <main
      className={`flex w-full items-center justify-center p-6 text-base-content ${fullScreen ? "min-h-dvh bg-base-200" : "min-h-80"}`}
    >
      <section
        aria-labelledby="unexpected-error-title"
        className="w-full max-w-xl rounded-box border border-base-300 bg-base-100 p-6 shadow-sm"
        role="alert"
      >
        <h1 className="text-lg font-semibold" id="unexpected-error-title">
          {translate("unexpectedErrorTitle")}
        </h1>
        <p className="mt-2 text-sm text-base-content/70">{translate("unexpectedErrorDescription")}</p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          {onGoHome && (
            <button className="btn btn-ghost btn-sm" onClick={onGoHome} type="button">
              {translate("returnHome")}
            </button>
          )}
          <button className="btn btn-primary btn-sm" onClick={() => window.location.reload()} type="button">
            {translate("reloadApp")}
          </button>
        </div>
      </section>
    </main>
  );
}
