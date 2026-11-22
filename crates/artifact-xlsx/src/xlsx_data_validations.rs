use super::*;

pub(crate) fn write_data_validation(
    worksheet: &mut rust_xlsxwriter::Worksheet,
    input: &Value,
) -> Result<(), ArtifactError> {
    let range_text = input.get("range").and_then(Value::as_str).ok_or_else(|| {
        ArtifactError::new("invalid_data_validation", "validation range is required")
    })?;
    let range = parse_a1_range(range_text)?;
    let rule = input
        .get("rule")
        .and_then(Value::as_object)
        .ok_or_else(|| {
            ArtifactError::new("invalid_data_validation", "validation rule is required")
        })?;
    let kind = rule.get("type").and_then(Value::as_str).unwrap_or_default();
    let mut validation = match kind {
        "list" => {
            if let Some(values) = rule.get("values").and_then(Value::as_array) {
                let strings = values
                    .iter()
                    .map(|value| {
                        value.as_str().map(str::to_owned).ok_or_else(|| {
                            ArtifactError::new(
                                "invalid_data_validation",
                                "list values must be strings",
                            )
                        })
                    })
                    .collect::<Result<Vec<_>, _>>()?;
                DataValidation::new()
                    .allow_list_strings(&strings)
                    .map_err(|error| {
                        ArtifactError::new("invalid_data_validation", error.to_string())
                    })?
            } else {
                let formula = rule
                    .get("formula1")
                    .and_then(Value::as_str)
                    .ok_or_else(|| {
                        ArtifactError::new(
                            "invalid_data_validation",
                            "list source formula is required",
                        )
                    })?;
                let formula = if formula.starts_with('=') {
                    formula.to_owned()
                } else {
                    format!("={formula}")
                };
                DataValidation::new().allow_list_formula(Formula::new(formula))
            }
        }
        "whole" | "decimal" => {
            let operator = rule
                .get("operator")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let first = rule
                .get("formula1")
                .and_then(Value::as_f64)
                .ok_or_else(|| {
                    ArtifactError::new(
                        "invalid_data_validation",
                        "numeric validation formula1 must be a number",
                    )
                })?;
            let second = rule.get("formula2").and_then(Value::as_f64);
            if (operator == "between" || operator == "notBetween") && second.is_none() {
                return Err(ArtifactError::new(
                    "invalid_data_validation",
                    "between validation requires formula2",
                ));
            }
            if kind == "whole" {
                let first = validation_integer(first)?;
                let second = second.map(validation_integer).transpose()?;
                let rule = validation_rule(operator, first, second)?;
                DataValidation::new().allow_whole_number(rule)
            } else {
                let rule = validation_rule(operator, first, second)?;
                DataValidation::new().allow_decimal_number(rule)
            }
        }
        "textLength" => {
            let operator = rule
                .get("operator")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let first = rule
                .get("formula1")
                .and_then(Value::as_u64)
                .and_then(|value| u32::try_from(value).ok())
                .ok_or_else(|| {
                    ArtifactError::new(
                        "invalid_data_validation",
                        "textLength formula1 must be a non-negative integer",
                    )
                })?;
            let second = rule
                .get("formula2")
                .and_then(Value::as_u64)
                .and_then(|value| u32::try_from(value).ok());
            if matches!(operator, "between" | "notBetween") && second.is_none() {
                return Err(ArtifactError::new(
                    "invalid_data_validation",
                    "between textLength validation requires formula2",
                ));
            }
            DataValidation::new().allow_text_length(validation_rule(operator, first, second)?)
        }
        "date" | "time" => {
            let operator = rule
                .get("operator")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let first = validation_formula(rule.get("formula1"))?;
            let second = rule
                .get("formula2")
                .map(|value| validation_formula(Some(value)))
                .transpose()?;
            if matches!(operator, "between" | "notBetween") && second.is_none() {
                return Err(ArtifactError::new(
                    "invalid_data_validation",
                    format!("between {kind} validation requires formula2"),
                ));
            }
            let rule = validation_formula_rule(operator, first, second)?;
            if kind == "date" {
                DataValidation::new().allow_date_formula(rule)
            } else {
                DataValidation::new().allow_time_formula(rule)
            }
        }
        "custom" => {
            let formula = rule
                .get("formula1")
                .and_then(Value::as_str)
                .ok_or_else(|| {
                    ArtifactError::new(
                        "invalid_data_validation",
                        "custom validation formula1 is required",
                    )
                })?;
            if !formula.trim().starts_with('=') || formula.len() > 8192 {
                return Err(ArtifactError::new(
                    "invalid_data_validation",
                    "custom validation formula must begin with = and be at most 8192 characters",
                ));
            }
            DataValidation::new().allow_custom(Formula::new(formula))
        }
        _ => {
            return Err(ArtifactError::new(
                "invalid_data_validation",
                format!("unsupported validation type: {kind}"),
            ));
        }
    };
    if let Some(value) = validation_option_bool(input, "ignoreBlank")? {
        validation = validation.ignore_blank(value);
    }
    if let Some(value) = validation_option_bool(input, "showDropdown")? {
        validation = validation.show_dropdown(value);
    }
    if let Some(value) = validation_option_bool(input, "showInputMessage")? {
        validation = validation.show_input_message(value);
    }
    if let Some(value) = validation_option_bool(input, "showErrorAlert")? {
        validation = validation.show_error_message(value);
    }
    if let Some(value) = validation_option_string(input, "inputTitle", 32)? {
        validation = validation
            .set_input_title(value)
            .map_err(|error| ArtifactError::new("invalid_data_validation", error.to_string()))?;
    }
    if let Some(value) = validation_option_string(input, "inputMessage", 255)? {
        validation = validation
            .set_input_message(value)
            .map_err(|error| ArtifactError::new("invalid_data_validation", error.to_string()))?;
    }
    if let Some(value) = validation_option_string(input, "errorTitle", 32)? {
        validation = validation
            .set_error_title(value)
            .map_err(|error| ArtifactError::new("invalid_data_validation", error.to_string()))?;
    }
    if let Some(value) = validation_option_string(input, "errorMessage", 255)? {
        validation = validation
            .set_error_message(value)
            .map_err(|error| ArtifactError::new("invalid_data_validation", error.to_string()))?;
    }
    if let Some(style) = input.get("errorStyle") {
        let style = style.as_str().ok_or_else(|| {
            ArtifactError::new("invalid_data_validation", "errorStyle must be a string")
        })?;
        validation = validation.set_error_style(match style {
            "stop" => DataValidationErrorStyle::Stop,
            "warning" => DataValidationErrorStyle::Warning,
            "information" => DataValidationErrorStyle::Information,
            _ => {
                return Err(ArtifactError::new(
                    "invalid_data_validation",
                    format!("unsupported errorStyle: {style}"),
                ));
            }
        });
    }
    worksheet
        .add_data_validation(
            range.first_row,
            range.first_col,
            range.last_row,
            range.last_col,
            &validation,
        )
        .map(|_| ())
        .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))
}

pub(crate) fn validation_option_string(
    input: &Value,
    key: &str,
    max_chars: usize,
) -> Result<Option<String>, ArtifactError> {
    let Some(value) = input.get(key) else {
        return Ok(None);
    };
    let value = value.as_str().ok_or_else(|| {
        ArtifactError::new("invalid_data_validation", format!("{key} must be a string"))
    })?;
    if value.chars().count() > max_chars {
        return Err(ArtifactError::new(
            "invalid_data_validation",
            format!("{key} exceeds {max_chars} characters"),
        ));
    }
    Ok(Some(value.to_string()))
}

pub(crate) fn validation_option_bool(
    input: &Value,
    key: &str,
) -> Result<Option<bool>, ArtifactError> {
    input
        .get(key)
        .map(|value| {
            value.as_bool().ok_or_else(|| {
                ArtifactError::new(
                    "invalid_data_validation",
                    format!("{key} must be a boolean"),
                )
            })
        })
        .transpose()
}

pub(crate) fn validation_integer(value: f64) -> Result<i32, ArtifactError> {
    if !value.is_finite()
        || value.fract() != 0.0
        || value < i32::MIN as f64
        || value > i32::MAX as f64
    {
        return Err(ArtifactError::new(
            "invalid_data_validation",
            "whole-number validation values must be signed 32-bit integers",
        ));
    }
    Ok(value as i32)
}

pub(crate) fn validation_formula(value: Option<&Value>) -> Result<Formula, ArtifactError> {
    let value = value.ok_or_else(|| {
        ArtifactError::new("invalid_data_validation", "validation formula is required")
    })?;
    let text = match value {
        Value::String(text) if !text.trim().is_empty() && text.len() <= 8192 => text.clone(),
        Value::Number(number) => number.to_string(),
        _ => {
            return Err(ArtifactError::new(
                "invalid_data_validation",
                "validation formula must be a number or formula string",
            ));
        }
    };
    Ok(Formula::new(if text.starts_with('=') {
        text
    } else {
        format!("={text}")
    }))
}

pub(crate) fn validation_formula_rule(
    operator: &str,
    first: Formula,
    second: Option<Formula>,
) -> Result<DataValidationRule<Formula>, ArtifactError> {
    use DataValidationRule as Rule;
    match (operator, second) {
        ("between", Some(second)) => Ok(Rule::Between(first, second)),
        ("notBetween", Some(second)) => Ok(Rule::NotBetween(first, second)),
        ("equal", _) => Ok(Rule::EqualTo(first)),
        ("notEqual", _) => Ok(Rule::NotEqualTo(first)),
        ("greaterThan", _) => Ok(Rule::GreaterThan(first)),
        ("greaterThanOrEqual", _) => Ok(Rule::GreaterThanOrEqualTo(first)),
        ("lessThan", _) => Ok(Rule::LessThan(first)),
        ("lessThanOrEqual", _) => Ok(Rule::LessThanOrEqualTo(first)),
        _ => Err(ArtifactError::new(
            "invalid_data_validation",
            format!("unsupported validation operator: {operator}"),
        )),
    }
}

pub(crate) fn validation_rule<T: Copy + IntoDataValidationValue>(
    operator: &str,
    first: T,
    second: Option<T>,
) -> Result<DataValidationRule<T>, ArtifactError> {
    use DataValidationRule as Rule;
    match (operator, second) {
        ("between", Some(second)) => Ok(Rule::Between(first, second)),
        ("notBetween", Some(second)) => Ok(Rule::NotBetween(first, second)),
        ("equal", _) => Ok(Rule::EqualTo(first)),
        ("notEqual", _) => Ok(Rule::NotEqualTo(first)),
        ("greaterThan", _) => Ok(Rule::GreaterThan(first)),
        ("greaterThanOrEqual", _) => Ok(Rule::GreaterThanOrEqualTo(first)),
        ("lessThan", _) => Ok(Rule::LessThan(first)),
        ("lessThanOrEqual", _) => Ok(Rule::LessThanOrEqualTo(first)),
        _ => Err(ArtifactError::new(
            "invalid_data_validation",
            format!("unsupported validation operator: {operator}"),
        )),
    }
}
