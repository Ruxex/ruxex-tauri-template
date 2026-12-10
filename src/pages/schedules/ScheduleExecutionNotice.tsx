import { useTranslation } from "react-i18next";

export function ScheduleExecutionNotice() {
  const { t } = useTranslation("schedules");

  return <p className="alert alert-info text-sm">{t("scheduleExecutionNotice")}</p>;
}
