import { CheckIcon } from "@heroicons/react/16/solid";

import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type { v2 } from "@/protocol";

type ServerRequestInputFormProps = {
  disabled: boolean;
  onSubmit: (answers: Record<string, { answers: string[] }>) => void;
  questions: v2.ToolRequestUserInputQuestion[];
};

export function ServerRequestInputForm({ disabled, onSubmit, questions }: ServerRequestInputFormProps) {
  const { t } = useTranslation("approvals");
  const idPrefix = useId().replaceAll(":", "");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});

  function submit() {
    const answerPayload = Object.fromEntries(
      questions.map((question) => {
        const selected = answers[question.id]?.trim();
        const note = notes[question.id]?.trim();
        const values = question.options?.length
          ? [
              ...(selected ? [selected] : []),
              ...(question.isOther && selected === "None of the above" && note ? [`user_note: ${note}`] : []),
            ]
          : [answers[question.id]?.trim() ?? ""].filter(Boolean);
        return [question.id, { answers: values }];
      }),
    );
    onSubmit(answerPayload);
  }

  return (
    <>
      {questions.map((question) => {
        const options = question.options ?? [];
        if (options.length === 0) {
          return (
            <label className="form-control mt-3 w-full" key={question.id}>
              <span className="label-text">{question.question}</span>
              <input
                className="input input-bordered input-sm mt-1 w-full"
                disabled={disabled}
                name={`answer-${question.id}`}
                onChange={(event) => setAnswers((current) => ({ ...current, [question.id]: event.target.value }))}
                type={question.isSecret ? "password" : "text"}
                value={answers[question.id] ?? ""}
              />
            </label>
          );
        }

        const radioName = `${idPrefix}-answer-${question.id}`;
        const otherLabel = "None of the above";
        const selected = answers[question.id] ?? "";
        return (
          <fieldset className="mt-3 rounded-box border border-base-300 p-3" key={question.id}>
            <legend className="px-1 text-sm font-medium">{question.question}</legend>
            <div className="space-y-2">
              {options.map((option, index) => {
                const optionId = `${radioName}-${index}`;
                return (
                  <label
                    className="flex cursor-pointer items-start gap-2 rounded-box px-2 py-2 hover:bg-base-200/70"
                    htmlFor={optionId}
                    key={option.label}
                  >
                    <input
                      checked={selected === option.label}
                      className="radio radio-sm mt-0.5"
                      disabled={disabled}
                      id={optionId}
                      name={radioName}
                      onChange={() => setAnswers((current) => ({ ...current, [question.id]: option.label }))}
                      type="radio"
                      value={option.label}
                    />
                    <span className="min-w-0">
                      <span className="block text-sm">{option.label}</span>
                      {option.description && (
                        <span className="block text-xs text-base-content/65">{option.description}</span>
                      )}
                    </span>
                  </label>
                );
              })}
              {question.isOther && (
                <>
                  <label
                    className="flex cursor-pointer items-center gap-2 rounded-box px-2 py-2 hover:bg-base-200/70"
                    htmlFor={`${radioName}-other`}
                  >
                    <input
                      checked={selected === otherLabel}
                      className="radio radio-sm"
                      disabled={disabled}
                      id={`${radioName}-other`}
                      name={radioName}
                      onChange={() => setAnswers((current) => ({ ...current, [question.id]: otherLabel }))}
                      type="radio"
                      value={otherLabel}
                    />
                    <span className="text-sm">{t("otherAnswer")}</span>
                  </label>
                  {selected === otherLabel && (
                    <label className="form-control px-2 pb-1">
                      <span className="label-text text-xs">{t("additionalDetailsOptional")}</span>
                      <textarea
                        className="textarea textarea-bordered textarea-sm mt-1 w-full"
                        disabled={disabled}
                        name={`note-${question.id}`}
                        onChange={(event) =>
                          setNotes((current) => ({ ...current, [question.id]: event.target.value }))
                        }
                        rows={2}
                        value={notes[question.id] ?? ""}
                      />
                    </label>
                  )}
                </>
              )}
            </div>
          </fieldset>
        );
      })}
      <div className="card-actions justify-end">
        <button
          aria-label={t("submit")}
          className="btn btn-primary btn-sm gap-1"
          disabled={
            disabled ||
            !questions.length ||
            questions.some((question) =>
              question.options?.length ? !answers[question.id] : !answers[question.id]?.trim(),
            )
          }
          onClick={submit}
          type="button"
        >
          <CheckIcon aria-hidden="true" className="size-4" />
          {t("submit")}
        </button>
      </div>
    </>
  );
}
