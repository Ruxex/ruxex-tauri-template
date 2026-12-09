import { invoke } from "@tauri-apps/api/core";
import type { ProjectColor, ProjectIcon } from "@/components/a-element/projects/project-metadata";

export type ScheduleCadence =
  | { kind: "once"; at: string }
  | { kind: "daily"; hour: number; minute: number; timeZone: string | null }
  | {
      kind: "weekly";
      weekdays: number[];
      hour: number;
      minute: number;
      timeZone: string | null;
    };

export type SchedulePermissionMode = "ask" | "read-only" | "full-access";

export type ScheduleInput = {
  name: string;
  prompt: string;
  icon: ProjectIcon;
  color: ProjectColor;
  threadId: string | null;
  cadence: ScheduleCadence;
  enabled: boolean;
  permissionMode: SchedulePermissionMode;
};

export type ScheduleRun = {
  threadId: string | null;
  at: string;
  success: boolean;
  message: string;
};

export type ScheduleRecord = ScheduleInput & {
  id: string;
  nextRunAt: string;
  lastRun: ScheduleRun | null;
  runs?: ScheduleRun[];
};

export function listSchedules(): Promise<ScheduleRecord[]> {
  return invoke<ScheduleRecord[]>("schedule_list");
}

export function createSchedule(input: ScheduleInput): Promise<ScheduleRecord> {
  return invoke<ScheduleRecord>("schedule_create", { input });
}

export function updateSchedule(id: string, input: ScheduleInput): Promise<ScheduleRecord> {
  return invoke<ScheduleRecord>("schedule_update", { id, input });
}

export function setScheduleEnabled(id: string, enabled: boolean): Promise<ScheduleRecord> {
  return invoke<ScheduleRecord>("schedule_set_enabled", { id, enabled });
}

export function deleteSchedule(id: string): Promise<void> {
  return invoke("schedule_delete", { id });
}

export function runScheduleNow(id: string): Promise<ScheduleRecord> {
  return invoke<ScheduleRecord>("schedule_run_now", { id });
}
