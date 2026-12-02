use tauri::State;

use crate::branding::Branding;
use crate::desktop_config::DesktopRuntimeState;

#[tauri::command]
pub(crate) fn get_branding(state: State<'_, DesktopRuntimeState>) -> Branding {
    state.config().branding.clone()
}
