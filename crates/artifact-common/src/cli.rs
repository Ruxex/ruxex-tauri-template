use crate::ArtifactError;

pub fn parse_flags(args: &[String]) -> Result<Vec<(String, Option<String>)>, ArtifactError> {
    let mut flags = Vec::new();
    let mut index = 0;
    while index < args.len() {
        let flag = &args[index];
        if flag == "--json" {
            flags.push((flag.clone(), None));
            index += 1;
            continue;
        }
        let Some(name) = flag.strip_prefix("--") else {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("expected a flag, got: {flag}"),
            ));
        };
        let value = args.get(index + 1).ok_or_else(|| {
            ArtifactError::new("invalid_arguments", format!("missing value for --{name}"))
        })?;
        if value.starts_with("--") {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("missing value for --{name}"),
            ));
        }
        flags.push((name.to_owned(), Some(value.clone())));
        index += 2;
    }
    Ok(flags)
}

pub fn required_flag<'a>(
    flags: &'a [(String, Option<String>)],
    name: &str,
) -> Result<&'a str, ArtifactError> {
    flags
        .iter()
        .find_map(|(flag, value)| (flag == name).then_some(value.as_deref()).flatten())
        .ok_or_else(|| ArtifactError::new("invalid_arguments", format!("--{name} is required")))
}

pub fn reject_unknown_flags(args: &[String]) -> Result<(), ArtifactError> {
    for argument in args {
        if argument != "--json" {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: {argument}"),
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{parse_flags, reject_unknown_flags, required_flag};

    fn args(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| (*value).to_string()).collect()
    }

    #[test]
    fn parses_value_and_json_flags_and_requires_named_values() {
        let flags = parse_flags(&args(&["--input", "report.docx", "--json"])).unwrap();
        assert_eq!(
            flags,
            vec![
                ("input".to_string(), Some("report.docx".to_string())),
                ("--json".to_string(), None),
            ]
        );
        assert_eq!(required_flag(&flags, "input").unwrap(), "report.docx");
        assert_eq!(
            required_flag(&flags, "output").unwrap_err().code,
            "invalid_arguments"
        );
        reject_unknown_flags(&args(&["--json"])).unwrap();
    }

    #[test]
    fn rejects_positional_unknown_and_missing_flag_values() {
        assert!(parse_flags(&args(&["input.docx"])).is_err());
        assert!(parse_flags(&args(&["--input"])).is_err());
        assert!(parse_flags(&args(&["--input", "--json"])).is_err());
        let error = parse_flags(&args(&["--json", "unexpected"])).unwrap_err();
        assert_eq!(error.code, "invalid_arguments");
        assert!(reject_unknown_flags(&args(&["--verbose"])).is_err());
    }
}
