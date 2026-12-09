use std::collections::HashSet;
use std::fs;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use chrono::{DateTime, Datelike, Duration, Local, LocalResult, NaiveDate, TimeZone, Utc};
use chrono_tz::Tz;
use serde::{Deserialize, Deserializer, Serialize};
use tokio::sync::Mutex as AsyncMutex;

pub trait ScheduleDispatcher {
    fn dispatch(
        &self,
        schedule: ScheduleRecord,
    ) -> impl Future<Output = Result<Option<String>, String>> + Send;
}

pub struct SchedulerState {
    in_flight: Arc<Mutex<HashSet<String>>>,
    operations: AsyncMutex<()>,
}

impl Default for SchedulerState {
    fn default() -> Self {
        Self {
            in_flight: Arc::new(Mutex::new(HashSet::new())),
            operations: AsyncMutex::new(()),
        }
    }
}

struct InFlightGuard {
    in_flight: Arc<Mutex<HashSet<String>>>,
    id: String,
}

impl Drop for InFlightGuard {
    fn drop(&mut self) {
        lock(&self.in_flight).remove(&self.id);
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|error| error.into_inner())
}

impl SchedulerState {
    fn lock_in_flight(&self) -> MutexGuard<'_, HashSet<String>> {
        lock(&self.in_flight)
    }
}

const SCHEDULES_FILE: &str = "schedules.json";
const CURRENT_SCHEMA_VERSION: u8 = 2;

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum SchedulePermissionMode {
    #[default]
    Ask,
    ReadOnly,
    FullAccess,
}

fn default_permission_mode() -> SchedulePermissionMode {
    SchedulePermissionMode::Ask
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ScheduleCadence {
    Once {
        at: String,
    },
    Daily {
        hour: u8,
        minute: u8,
        #[serde(default)]
        #[serde(rename = "timeZone")]
        time_zone: Option<String>,
    },
    Weekly {
        weekdays: Vec<u8>,
        hour: u8,
        minute: u8,
        #[serde(default)]
        #[serde(rename = "timeZone")]
        time_zone: Option<String>,
    },
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum RawScheduleCadence {
    Once {
        at: String,
    },
    Daily {
        hour: u8,
        minute: u8,
        #[serde(default)]
        #[serde(rename = "timeZone")]
        time_zone: Option<String>,
    },
    Weekly {
        #[serde(default)]
        weekdays: Option<Vec<u8>>,
        #[serde(default)]
        weekday: Option<u8>,
        hour: u8,
        minute: u8,
        #[serde(default)]
        #[serde(rename = "timeZone")]
        time_zone: Option<String>,
    },
}

impl<'de> Deserialize<'de> for ScheduleCadence {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        match RawScheduleCadence::deserialize(deserializer)? {
            RawScheduleCadence::Once { at } => Ok(Self::Once { at }),
            RawScheduleCadence::Daily {
                hour,
                minute,
                time_zone,
            } => Ok(Self::Daily {
                hour,
                minute,
                time_zone,
            }),
            RawScheduleCadence::Weekly {
                weekdays,
                weekday,
                hour,
                minute,
                time_zone,
            } => Ok(Self::Weekly {
                weekdays: weekdays
                    .or_else(|| weekday.map(|day| vec![day]))
                    .unwrap_or_default(),
                hour,
                minute,
                time_zone,
            }),
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleInput {
    pub name: String,
    pub prompt: String,
    pub icon: String,
    pub color: String,
    pub thread_id: Option<String>,
    pub cadence: ScheduleCadence,
    #[serde(default = "enabled_by_default")]
    pub enabled: bool,
    #[serde(default = "default_permission_mode")]
    pub permission_mode: SchedulePermissionMode,
}

fn enabled_by_default() -> bool {
    true
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleRun {
    pub thread_id: Option<String>,
    pub at: String,
    pub success: bool,
    pub message: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleRecord {
    pub id: String,
    pub name: String,
    pub prompt: String,
    pub icon: String,
    pub color: String,
    pub thread_id: Option<String>,
    pub cadence: ScheduleCadence,
    #[serde(default = "default_permission_mode")]
    pub permission_mode: SchedulePermissionMode,
    pub next_run_at: String,
    pub enabled: bool,
    pub last_run: Option<ScheduleRun>,
    #[serde(default)]
    pub runs: Vec<ScheduleRun>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleFile {
    #[serde(default)]
    pub schema_version: u8,
    pub schedules: Vec<ScheduleRecord>,
}

impl Default for ScheduleFile {
    fn default() -> Self {
        Self {
            schema_version: CURRENT_SCHEMA_VERSION,
            schedules: Vec::new(),
        }
    }
}

pub fn file_path(home: &Path) -> PathBuf {
    home.join(SCHEDULES_FILE)
}

impl SchedulerState {
    pub async fn list(&self, home: &Path) -> Result<Vec<ScheduleRecord>, String> {
        let _guard = self.operations.lock().await;
        Ok(load(home)?.schedules)
    }

    pub async fn create(
        &self,
        home: &Path,
        input: ScheduleInput,
    ) -> Result<ScheduleRecord, String> {
        let _guard = self.operations.lock().await;
        let mut file = load(home)?;
        let id = format!(
            "schedule-{}-{}",
            Utc::now().timestamp_millis(),
            std::process::id()
        );
        let record = new_record(id, input, Utc::now())?;
        file.schedules.push(record.clone());
        save(home, &file)?;
        Ok(record)
    }

    pub async fn update(
        &self,
        home: &Path,
        id: &str,
        input: ScheduleInput,
    ) -> Result<ScheduleRecord, String> {
        let _guard = self.operations.lock().await;
        let mut file = load(home)?;
        let index = file
            .schedules
            .iter()
            .position(|schedule| schedule.id == id)
            .ok_or_else(|| "schedule not found".to_string())?;
        let record = updated_record(&file.schedules[index], input, Utc::now())?;
        file.schedules[index] = record.clone();
        save(home, &file)?;
        Ok(record)
    }

    pub async fn set_enabled(
        &self,
        home: &Path,
        id: &str,
        enabled: bool,
    ) -> Result<ScheduleRecord, String> {
        let _guard = self.operations.lock().await;
        let mut file = load(home)?;
        let index = file
            .schedules
            .iter()
            .position(|schedule| schedule.id == id)
            .ok_or_else(|| "schedule not found".to_string())?;
        file.schedules[index].enabled = enabled;
        let record = file.schedules[index].clone();
        save(home, &file)?;
        Ok(record)
    }

    pub async fn delete(&self, home: &Path, id: &str) -> Result<(), String> {
        let _guard = self.operations.lock().await;
        let mut file = load(home)?;
        let before = file.schedules.len();
        file.schedules.retain(|schedule| schedule.id != id);
        if file.schedules.len() == before {
            return Err("schedule not found".to_string());
        }
        save(home, &file)
    }

    pub async fn run_now<D: ScheduleDispatcher>(
        &self,
        home: &Path,
        id: &str,
        dispatcher: Option<&D>,
    ) -> Result<ScheduleRecord, String> {
        match self
            .run_schedule_with(home, id, RunMode::Manual, dispatcher)
            .await?
        {
            RunScheduleOutcome::Completed(record) => Ok(*record),
            RunScheduleOutcome::Missing => {
                Err("schedule not found or was deleted during dispatch".to_string())
            }
            RunScheduleOutcome::Skipped => Err("schedule is already running".to_string()),
        }
    }

    pub async fn run_due<D: ScheduleDispatcher>(
        &self,
        home: &Path,
        dispatcher: Option<&D>,
    ) -> Result<(), String> {
        let now = Utc::now();
        let due_ids = {
            let _guard = self.operations.lock().await;
            load(home)?
                .schedules
                .into_iter()
                .filter(|schedule| is_due(schedule, now))
                .map(|schedule| schedule.id)
                .collect::<Vec<_>>()
        };

        for id in due_ids {
            self.run_schedule_with(home, &id, RunMode::Due(now), dispatcher)
                .await?;
        }
        Ok(())
    }

    async fn run_schedule_with<D: ScheduleDispatcher>(
        &self,
        home: &Path,
        id: &str,
        mode: RunMode,
        dispatcher: Option<&D>,
    ) -> Result<RunScheduleOutcome, String> {
        let (snapshot, _run_guard) = {
            let _operation = self.operations.lock().await;
            let Some(snapshot) = load(home)?
                .schedules
                .into_iter()
                .find(|schedule| schedule.id == id)
            else {
                return Ok(RunScheduleOutcome::Missing);
            };
            if let RunMode::Due(now) = mode
                && !is_due(&snapshot, now)
            {
                return Ok(RunScheduleOutcome::Skipped);
            }
            if !self.lock_in_flight().insert(id.to_string()) {
                return Ok(RunScheduleOutcome::Skipped);
            }
            (
                snapshot,
                InFlightGuard {
                    in_flight: Arc::clone(&self.in_flight),
                    id: id.to_string(),
                },
            )
        };
        let started_at = Utc::now();
        let result = match dispatcher {
            Some(dispatcher) => dispatcher.dispatch(snapshot).await,
            None => Err("app server unavailable".to_string()),
        };

        let _guard = self.operations.lock().await;
        let finalization = (|| {
            let mut file = load(home)?;
            let Some(index) = file.schedules.iter().position(|schedule| schedule.id == id) else {
                return Ok(RunScheduleOutcome::Missing);
            };
            let record = apply_run_result(&file.schedules[index], started_at, result);
            file.schedules[index] = record.clone();
            save(home, &file)?;
            Ok(RunScheduleOutcome::Completed(Box::new(record)))
        })();
        finalization
    }
}

enum RunMode {
    Manual,
    Due(DateTime<Utc>),
}

enum RunScheduleOutcome {
    Completed(Box<ScheduleRecord>),
    Missing,
    Skipped,
}

fn is_due(schedule: &ScheduleRecord, now: DateTime<Utc>) -> bool {
    schedule.enabled
        && DateTime::parse_from_rfc3339(&schedule.next_run_at)
            .map(|next| next.with_timezone(&Utc) <= now)
            .unwrap_or(false)
}

pub fn load(home: &Path) -> Result<ScheduleFile, String> {
    load_at(home, Utc::now())
}

fn load_at(home: &Path, now: DateTime<Utc>) -> Result<ScheduleFile, String> {
    let path = file_path(home);
    if !path.exists() {
        return Ok(ScheduleFile::default());
    }
    let content =
        fs::read_to_string(&path).map_err(|error| format!("failed to read schedules: {error}"))?;
    let mut file: ScheduleFile = serde_json::from_str(&content)
        .map_err(|error| format!("failed to decode schedules: {error}"))?;
    if file.schema_version < CURRENT_SCHEMA_VERSION {
        for schedule in &mut file.schedules {
            if matches!(
                schedule.cadence,
                ScheduleCadence::Daily {
                    time_zone: None,
                    ..
                } | ScheduleCadence::Weekly {
                    time_zone: None,
                    ..
                }
            ) && !parse_timestamp(&schedule.next_run_at).is_some_and(|next| next <= now)
            {
                schedule.next_run_at = next_run_after(&schedule.cadence, now)
                    .ok_or_else(|| {
                        format!("failed to migrate next run for schedule {}", schedule.id)
                    })?
                    .to_rfc3339();
            }
        }
        file.schema_version = CURRENT_SCHEMA_VERSION;
        save(home, &file)?;
    }
    Ok(file)
}

pub fn save(home: &Path, schedules: &ScheduleFile) -> Result<(), String> {
    fs::create_dir_all(home).map_err(|error| format!("failed to create schedule home: {error}"))?;
    let path = file_path(home);
    let temporary = path.with_extension("json.tmp");
    let content = serde_json::to_string_pretty(schedules)
        .map_err(|error| format!("failed to encode schedules: {error}"))?;
    fs::write(&temporary, format!("{content}\n"))
        .map_err(|error| format!("failed to write schedules: {error}"))?;
    fs::rename(&temporary, &path).map_err(|error| format!("failed to replace schedules: {error}"))
}

pub fn validate_input(input: &ScheduleInput, now: DateTime<Utc>) -> Result<(), String> {
    if input.name.trim().is_empty() || input.name.chars().count() > 120 {
        return Err("schedule name must be 1-120 characters".to_string());
    }
    if input.prompt.trim().is_empty() {
        return Err("schedule prompt must not be empty".to_string());
    }
    match &input.cadence {
        ScheduleCadence::Once { at } => parse_timestamp(at)
            .filter(|value| *value > now)
            .map(|_| ())
            .ok_or_else(|| "one-shot schedule must be in the future".to_string()),
        ScheduleCadence::Daily { hour, minute, .. } => {
            validate_time(*hour, *minute)?;
            validate_time_zone(&input.cadence)
        }
        ScheduleCadence::Weekly {
            weekdays,
            hour,
            minute,
            ..
        } => {
            if weekdays.is_empty() || weekdays.iter().any(|weekday| *weekday > 6) {
                return Err("weekly schedule weekdays must contain values from 0-6".to_string());
            }
            validate_time(*hour, *minute)?;
            validate_time_zone(&input.cadence)
        }
    }
}

fn validate_time(hour: u8, minute: u8) -> Result<(), String> {
    if hour >= 24 || minute >= 60 {
        return Err("schedule time is outside the 24-hour clock".to_string());
    }
    Ok(())
}

fn validate_time_zone(cadence: &ScheduleCadence) -> Result<(), String> {
    if let Some(time_zone) = recurring_time_zone(cadence) {
        time_zone
            .parse::<Tz>()
            .map_err(|_| format!("unknown schedule timezone: {time_zone}"))?;
    }
    Ok(())
}

pub fn next_run_after(cadence: &ScheduleCadence, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
    match cadence {
        ScheduleCadence::Once { at } => parse_timestamp(at).filter(|value| *value > now),
        ScheduleCadence::Daily { time_zone, .. } | ScheduleCadence::Weekly { time_zone, .. } => {
            match time_zone {
                Some(name) => next_recurring_in_zone(cadence, now, &name.parse::<Tz>().ok()?),
                None => next_recurring_in_zone(cadence, now, &Local),
            }
        }
    }
}

pub fn new_record(
    id: String,
    mut input: ScheduleInput,
    now: DateTime<Utc>,
) -> Result<ScheduleRecord, String> {
    normalize_input(&mut input);
    validate_input(&input, now)?;
    let next = next_run_after(&input.cadence, now)
        .ok_or_else(|| "schedule has no future run".to_string())?;
    Ok(ScheduleRecord {
        id,
        name: input.name,
        prompt: input.prompt,
        icon: input.icon,
        color: input.color,
        thread_id: input.thread_id,
        cadence: input.cadence,
        permission_mode: input.permission_mode,
        next_run_at: next.to_rfc3339(),
        enabled: input.enabled,
        last_run: None,
        runs: Vec::new(),
    })
}

pub fn updated_record(
    previous: &ScheduleRecord,
    mut input: ScheduleInput,
    now: DateTime<Utc>,
) -> Result<ScheduleRecord, String> {
    normalize_input(&mut input);
    validate_input(&input, now)?;
    let next = next_run_after(&input.cadence, now)
        .ok_or_else(|| "schedule has no future run".to_string())?;
    Ok(ScheduleRecord {
        id: previous.id.clone(),
        name: input.name,
        prompt: input.prompt,
        icon: input.icon,
        color: input.color,
        thread_id: input.thread_id,
        cadence: input.cadence,
        permission_mode: input.permission_mode,
        next_run_at: next.to_rfc3339(),
        enabled: input.enabled,
        last_run: previous.last_run.clone(),
        runs: previous.runs.clone(),
    })
}

fn normalize_input(input: &mut ScheduleInput) {
    if let ScheduleCadence::Weekly { weekdays, .. } = &mut input.cadence {
        weekdays.sort_unstable();
        weekdays.dedup();
    }
}

pub fn apply_run_result(
    current: &ScheduleRecord,
    started_at: DateTime<Utc>,
    result: Result<Option<String>, String>,
) -> ScheduleRecord {
    let mut updated = current.clone();
    updated.last_run = Some(ScheduleRun {
        thread_id: result.as_ref().ok().and_then(Clone::clone),
        at: started_at.to_rfc3339(),
        success: result.is_ok(),
        message: result
            .as_ref()
            .map(|_| "dispatched".to_string())
            .unwrap_or_else(|error| error.clone()),
    });
    if let Some(run) = updated.last_run.clone() {
        updated.runs.push(run);
        if updated.runs.len() > 50 {
            let keep_from = updated.runs.len() - 50;
            updated.runs.drain(..keep_from);
        }
    }
    if updated.thread_id.is_none() {
        if let Ok(Some(thread_id)) = result {
            updated.thread_id = Some(thread_id);
        }
    }
    if let Some(next) = next_after_run(&updated.cadence, started_at) {
        updated.next_run_at = next.to_rfc3339();
    } else {
        updated.enabled = false;
    }
    updated
}

pub fn next_after_run(cadence: &ScheduleCadence, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
    match cadence {
        ScheduleCadence::Once { .. } => None,
        _ => next_run_after(cadence, now),
    }
}

fn parse_timestamp(value: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(value)
        .ok()
        .map(|value| value.with_timezone(&Utc))
}

fn recurring_time_zone(cadence: &ScheduleCadence) -> Option<&str> {
    match cadence {
        ScheduleCadence::Daily { time_zone, .. } | ScheduleCadence::Weekly { time_zone, .. } => {
            time_zone.as_deref()
        }
        ScheduleCadence::Once { .. } => None,
    }
}

fn next_recurring_in_zone<Z>(
    cadence: &ScheduleCadence,
    now: DateTime<Utc>,
    time_zone: &Z,
) -> Option<DateTime<Utc>>
where
    Z: TimeZone,
{
    let local_now = now.with_timezone(time_zone);
    let (hour, minute) = match cadence {
        ScheduleCadence::Daily { hour, minute, .. }
        | ScheduleCadence::Weekly { hour, minute, .. } => (*hour, *minute),
        ScheduleCadence::Once { .. } => return None,
    };
    let mut date = local_now.date_naive();
    for _ in 0..=7 {
        let selected = match cadence {
            ScheduleCadence::Daily { .. } => true,
            ScheduleCadence::Weekly { weekdays, .. } => {
                weekdays.contains(&date.weekday().num_days_from_sunday().try_into().ok()?)
            }
            ScheduleCadence::Once { .. } => false,
        };
        if selected {
            let candidate = resolve_local_time(time_zone, date, hour, minute)?;
            if candidate > now {
                return Some(candidate);
            }
        }
        date += Duration::days(1);
    }
    None
}

fn resolve_local_time<Z>(
    time_zone: &Z,
    date: NaiveDate,
    hour: u8,
    minute: u8,
) -> Option<DateTime<Utc>>
where
    Z: TimeZone,
{
    let requested = date.and_hms_opt(u32::from(hour), u32::from(minute), 0)?;
    for offset in 0..=180 {
        let candidate = requested + Duration::minutes(offset);
        match time_zone.from_local_datetime(&candidate) {
            LocalResult::Single(value) => return Some(value.with_timezone(&Utc)),
            LocalResult::Ambiguous(first, second) => {
                return Some(std::cmp::min(
                    first.with_timezone(&Utc),
                    second.with_timezone(&Utc),
                ));
            }
            LocalResult::None => {}
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::{
        ScheduleCadence, ScheduleDispatcher, ScheduleFile, ScheduleInput, SchedulePermissionMode,
        SchedulerState, apply_run_result, load, new_record, next_run_after, save,
    };
    use chrono::{DateTime, Utc};
    use std::fs;
    use std::future::Future;
    use std::path::PathBuf;

    fn now() -> DateTime<Utc> {
        "2026-10-19T16:00:00Z".parse().unwrap()
    }

    fn input(cadence: ScheduleCadence) -> ScheduleInput {
        ScheduleInput {
            name: "Checks".to_string(),
            prompt: "run checks".to_string(),
            icon: "calendar".to_string(),
            color: "blue".to_string(),
            thread_id: None,
            cadence,
            enabled: true,
            permission_mode: SchedulePermissionMode::Ask,
        }
    }

    #[test]
    fn normalizes_weekdays_and_rejects_empty_or_out_of_range_sets() {
        let record = new_record(
            "schedule-1".to_string(),
            input(ScheduleCadence::Weekly {
                weekdays: vec![4, 2, 4],
                hour: 15,
                minute: 0,
                time_zone: Some("UTC".to_string()),
            }),
            now(),
        )
        .unwrap();

        assert_eq!(
            record.cadence,
            ScheduleCadence::Weekly {
                weekdays: vec![2, 4],
                hour: 15,
                minute: 0,
                time_zone: Some("UTC".to_string()),
            }
        );

        for weekdays in [vec![], vec![7]] {
            assert!(
                new_record(
                    "schedule-invalid".to_string(),
                    input(ScheduleCadence::Weekly {
                        weekdays,
                        hour: 15,
                        minute: 0,
                        time_zone: Some("UTC".to_string()),
                    }),
                    now(),
                )
                .is_err()
            );
        }
    }

    #[test]
    fn deserializes_legacy_scalar_weekday() {
        let file: ScheduleFile = serde_json::from_value(serde_json::json!({
            "schemaVersion": 1,
            "schedules": [{
                "id": "legacy",
                "name": "Legacy",
                "prompt": "run it",
                "icon": "calendar",
                "color": "blue",
                "threadId": null,
                "cadence": {
                    "kind": "weekly",
                    "weekday": 4,
                    "hour": 15,
                    "minute": 0,
                    "timeZone": "UTC"
                },
                "nextRunAt": "2026-10-22T15:00:00Z",
                "enabled": true,
                "lastRun": null
            }]
        }))
        .unwrap();

        assert_eq!(
            file.schedules[0].cadence,
            ScheduleCadence::Weekly {
                weekdays: vec![4],
                hour: 15,
                minute: 0,
                time_zone: Some("UTC".to_string()),
            }
        );
    }

    #[test]
    fn selects_earliest_selected_weekday() {
        let cadence = ScheduleCadence::Weekly {
            weekdays: vec![2, 4],
            hour: 15,
            minute: 0,
            time_zone: Some("UTC".to_string()),
        };

        assert_eq!(
            next_run_after(&cadence, now()).unwrap().to_rfc3339(),
            "2026-10-20T15:00:00+00:00"
        );
    }

    #[test]
    fn persists_schedule_file_round_trip() {
        let home = temp_home("round-trip");
        let record = new_record(
            "schedule-1".to_string(),
            input(ScheduleCadence::Daily {
                hour: 9,
                minute: 0,
                time_zone: Some("UTC".to_string()),
            }),
            now(),
        )
        .unwrap();
        save(
            &home,
            &ScheduleFile {
                schedules: vec![record.clone()],
                ..ScheduleFile::default()
            },
        )
        .unwrap();

        assert_eq!(load(&home).unwrap().schedules, vec![record]);
        let _ = fs::remove_dir_all(home);
    }

    #[tokio::test]
    async fn scheduler_state_supports_create_update_enable_and_delete() {
        let home = temp_home("crud");
        let state = SchedulerState::default();
        let cadence = ScheduleCadence::Daily {
            hour: 9,
            minute: 30,
            time_zone: Some("UTC".to_string()),
        };
        let created = state.create(&home, input(cadence.clone())).await.unwrap();
        assert_eq!(state.list(&home).await.unwrap(), vec![created.clone()]);

        let mut replacement = input(cadence);
        replacement.name = "Updated checks".to_string();
        let updated = state.update(&home, &created.id, replacement).await.unwrap();
        assert_eq!(updated.name, "Updated checks");

        let disabled = state.set_enabled(&home, &created.id, false).await.unwrap();
        assert!(!disabled.enabled);
        state.delete(&home, &created.id).await.unwrap();
        assert!(state.list(&home).await.unwrap().is_empty());
        fs::remove_dir_all(home).unwrap();
    }

    #[tokio::test]
    async fn scheduler_state_reports_missing_ids_and_records_unavailable_dispatch() {
        let home = temp_home("missing-and-unavailable");
        let state = SchedulerState::default();
        let missing = "not-present";
        assert_eq!(
            state
                .update(
                    &home,
                    missing,
                    input(ScheduleCadence::Daily {
                        hour: 9,
                        minute: 0,
                        time_zone: Some("UTC".to_string()),
                    })
                )
                .await
                .unwrap_err(),
            "schedule not found"
        );
        assert_eq!(
            state.set_enabled(&home, missing, false).await.unwrap_err(),
            "schedule not found"
        );
        assert_eq!(
            state.delete(&home, missing).await.unwrap_err(),
            "schedule not found"
        );

        let schedule = state
            .create(
                &home,
                input(ScheduleCadence::Once {
                    at: (Utc::now() + chrono::Duration::days(1)).to_rfc3339(),
                }),
            )
            .await
            .unwrap();
        let result = state
            .run_now::<TestDispatcher>(&home, &schedule.id, None)
            .await
            .unwrap();
        assert!(!result.last_run.as_ref().unwrap().success);
        assert_eq!(result.last_run.unwrap().message, "app server unavailable");
        assert!(!result.enabled);
        fs::remove_dir_all(home).unwrap();
    }

    #[tokio::test]
    async fn due_schedules_record_dispatch_results_and_skip_disabled_entries() {
        let home = temp_home("due-runs");
        let state = SchedulerState::default();
        let mut due = state
            .create(
                &home,
                input(ScheduleCadence::Daily {
                    hour: 9,
                    minute: 0,
                    time_zone: Some("UTC".to_string()),
                }),
            )
            .await
            .unwrap();
        due.next_run_at = (Utc::now() - chrono::Duration::minutes(1)).to_rfc3339();
        let mut disabled = due.clone();
        disabled.id = "disabled".to_string();
        disabled.enabled = false;
        save(
            &home,
            &ScheduleFile {
                schedules: vec![due.clone(), disabled],
                ..ScheduleFile::default()
            },
        )
        .unwrap();

        state
            .run_due(
                &home,
                Some(&TestDispatcher(Err("dispatch failed".to_string()))),
            )
            .await
            .unwrap();
        let saved = load(&home).unwrap();
        assert_eq!(saved.schedules.len(), 2);
        let completed = saved
            .schedules
            .iter()
            .find(|schedule| schedule.id == due.id)
            .unwrap();
        assert_eq!(
            completed.last_run.as_ref().unwrap().message,
            "dispatch failed"
        );
        assert!(completed.enabled);
        assert!(
            saved
                .schedules
                .iter()
                .find(|schedule| schedule.id == "disabled")
                .unwrap()
                .last_run
                .is_none()
        );
        fs::remove_dir_all(home).unwrap();
    }

    struct TestDispatcher(Result<Option<String>, String>);

    impl ScheduleDispatcher for TestDispatcher {
        fn dispatch(
            &self,
            _schedule: super::ScheduleRecord,
        ) -> impl Future<Output = Result<Option<String>, String>> + Send {
            let result = self.0.clone();
            async move { result }
        }
    }

    #[test]
    fn updates_run_result_and_disables_one_shot() {
        let once = new_record(
            "schedule-once".to_string(),
            input(ScheduleCadence::Once {
                at: "2026-10-20T15:00:00Z".to_string(),
            }),
            now(),
        )
        .unwrap();
        let updated = apply_run_result(&once, now(), Ok(Some("thread-1".to_string())));

        assert!(!updated.enabled);
        assert_eq!(updated.thread_id.as_deref(), Some("thread-1"));
        assert!(updated.last_run.unwrap().success);
    }

    fn temp_home(label: &str) -> PathBuf {
        std::env::temp_dir().join(format!("ruxex-scheduler-{label}-{}", std::process::id()))
    }
}
