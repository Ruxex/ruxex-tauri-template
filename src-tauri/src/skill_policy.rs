use std::collections::BTreeSet;

use serde::Serialize;

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct SkillPolicy {
    disabled_skills: BTreeSet<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopUiPolicy {
    pub hidden_skills: Vec<String>,
    pub default_skill_roots: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub system_skill_roots: Vec<String>,
    pub user_skill_roots: Vec<String>,
}

impl SkillPolicy {
    pub fn disable(mut self, name: impl Into<String>) -> Self {
        let name = name.into().trim().to_string();
        if !name.is_empty() {
            self.disabled_skills.insert(name);
        }
        self
    }

    pub fn ui_policy(&self) -> DesktopUiPolicy {
        DesktopUiPolicy {
            hidden_skills: self.disabled_skills.iter().cloned().collect(),
            default_skill_roots: Vec::new(),
            system_skill_roots: Vec::new(),
            user_skill_roots: Vec::new(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::SkillPolicy;
    use serde_json::json;

    #[test]
    fn skill_policy_deduplicates_disabled_names_and_exposes_ui_projection() {
        let policy = SkillPolicy::default()
            .disable("imagegen")
            .disable("imagegen")
            .disable("review");

        assert_eq!(
            policy.ui_policy().hidden_skills,
            vec!["imagegen".to_string(), "review".to_string()]
        );
        assert_eq!(
            serde_json::to_value(policy.ui_policy()).unwrap(),
            json!({
                "hiddenSkills": ["imagegen", "review"],
                "defaultSkillRoots": [],
                "userSkillRoots": []
            })
        );
    }
}
