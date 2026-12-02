import { parsePatchFiles } from "@pierre/diffs";
import { useTranslation } from "react-i18next";

export function TurnDiffPanel({ diff, onSelectFile }: { diff: string; onSelectFile?: (path: string) => void }) {
  const { t } = useTranslation("chats");
  const files = parsePatchFiles(diff).flatMap((patch) => patch.files);
  const added = files.reduce(
    (total, file) => total + file.hunks.reduce((fileTotal, hunk) => fileTotal + hunk.additionLines, 0),
    0,
  );
  const deleted = files.reduce(
    (total, file) => total + file.hunks.reduce((fileTotal, hunk) => fileTotal + hunk.deletionLines, 0),
    0,
  );

  if (files.length === 0) {
    return null;
  }

  return (
    <section aria-label={t("turnChanges")} className="mt-3 rounded-box border border-base-300 bg-base-100 text-sm">
      <header className="flex items-baseline gap-3 border-b border-base-300 px-3 py-2">
        <h3 className="text-sm font-medium">{t("turnChanges")}</h3>
        <span className="text-xs text-base-content/60">{t("turnDiffFiles", { count: files.length })}</span>
        <span className="ml-auto shrink-0 text-xs tabular-nums">
          <span className="text-success">+{added}</span>
          <span className="ml-2 text-error">−{deleted}</span>
        </span>
      </header>
      <ul className="divide-y divide-base-300">
        {files.map((file) => {
          const fileAdded = file.hunks.reduce((total, hunk) => total + hunk.additionLines, 0);
          const fileDeleted = file.hunks.reduce((total, hunk) => total + hunk.deletionLines, 0);

          return (
            <li key={`${file.prevName ?? ""}:${file.name}`}>
              <button
                aria-label={t("openTurnDiffFile", { path: file.name })}
                className="flex w-full min-w-0 items-center gap-2 px-3 py-2 text-left text-xs hover:bg-base-200"
                onClick={() => onSelectFile?.(file.name)}
                type="button"
              >
                <span className="min-w-0 flex-1 truncate font-mono" title={file.name}>
                  {file.name}
                </span>
                <span className="shrink-0 text-base-content/50">{changeLabel(file.type)}</span>
                <span className="shrink-0 tabular-nums">
                  <span className="text-success">+{fileAdded}</span>
                  <span className="ml-1 text-error">−{fileDeleted}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function changeLabel(type: string): string {
  switch (type) {
    case "new":
      return "A";
    case "deleted":
      return "D";
    case "rename-pure":
    case "rename-changed":
      return "R";
    default:
      return "M";
  }
}
