use serde::Serialize;

/// Describes how this desktop host delivers additional instructions to its provider.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ProviderInstructionDelivery {
    DeveloperMessage,
    BaseInstructions,
}

/// Tauri-side provider capability used when composing app-specific instructions.
pub trait ProviderPromptPolicy: Send + Sync {
    fn instruction_delivery(&self) -> ProviderInstructionDelivery;
}

/// A fixed prompt-delivery policy for a provider integration.
#[derive(Clone, Copy, Debug)]
pub struct StaticProviderPromptPolicy(pub ProviderInstructionDelivery);

impl ProviderPromptPolicy for StaticProviderPromptPolicy {
    fn instruction_delivery(&self) -> ProviderInstructionDelivery {
        self.0
    }
}
