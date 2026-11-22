use super::*;

pub(crate) fn conditional_option_bool(
    input: &Value,
    key: &str,
    default: bool,
) -> Result<bool, ArtifactError> {
    match input.get(key) {
        None => Ok(default),
        Some(Value::Bool(value)) => Ok(*value),
        Some(_) => Err(ArtifactError::new(
            "invalid_conditional_format",
            format!("{key} must be a boolean"),
        )),
    }
}

pub(crate) fn conditional_option_u64(
    input: &Value,
    key: &str,
    default: u64,
) -> Result<u64, ArtifactError> {
    match input.get(key) {
        None => Ok(default),
        Some(value) => value.as_u64().ok_or_else(|| {
            ArtifactError::new(
                "invalid_conditional_format",
                format!("{key} must be a non-negative integer"),
            )
        }),
    }
}

pub(crate) fn parse_conditional_threshold(
    value: &Value,
) -> Result<(ConditionalFormatType, f64), ArtifactError> {
    let (kind, raw_value): (&str, Option<f64>) = match value {
        Value::Number(number) => ("num", number.as_f64()),
        Value::String(text) if text == "min" || text == "max" => (text, None),
        Value::String(text) if text.ends_with('%') => {
            let number = text.trim_end_matches('%').parse::<f64>().ok();
            ("percent", number)
        }
        Value::Object(object) => {
            let kind = object.get("type").and_then(Value::as_str).ok_or_else(|| {
                ArtifactError::new("invalid_conditional_format", "threshold type is required")
            })?;
            let raw = object.get("value").and_then(|value| {
                value
                    .as_f64()
                    .or_else(|| value.as_str()?.parse::<f64>().ok())
            });
            (kind, raw)
        }
        _ => {
            return Err(ArtifactError::new(
                "invalid_conditional_format",
                "invalid conditional formatting threshold",
            ));
        }
    };
    let (rule_type, default_value) = match kind {
        "min" => (ConditionalFormatType::Lowest, 0.0),
        "max" => (ConditionalFormatType::Highest, 0.0),
        "num" => (ConditionalFormatType::Number, f64::NAN),
        "percent" => (ConditionalFormatType::Percent, f64::NAN),
        "percentile" => (ConditionalFormatType::Percentile, f64::NAN),
        _ => {
            return Err(ArtifactError::new(
                "invalid_conditional_format",
                format!("unsupported threshold type: {kind}"),
            ));
        }
    };
    let numeric = raw_value.unwrap_or(default_value);
    if !numeric.is_finite()
        || ((kind == "percent" || kind == "percentile") && !(0.0..=100.0).contains(&numeric))
    {
        return Err(ArtifactError::new(
            "invalid_conditional_format",
            "threshold value must be finite and percentages must be from 0 through 100",
        ));
    }
    Ok((rule_type, numeric))
}

pub(crate) fn conditional_thresholds(
    input: Option<&Value>,
    expected: usize,
    has_midpoint: bool,
) -> Result<Vec<(ConditionalFormatType, f64)>, ArtifactError> {
    if let Some(input) = input {
        let values = input.as_array().ok_or_else(|| {
            ArtifactError::new("invalid_conditional_format", "thresholds must be an array")
        })?;
        if values.len() != expected {
            return Err(ArtifactError::new(
                "invalid_conditional_format",
                format!("expected {expected} thresholds"),
            ));
        }
        return values.iter().map(parse_conditional_threshold).collect();
    }
    if has_midpoint {
        Ok(vec![
            (ConditionalFormatType::Lowest, 0.0),
            (ConditionalFormatType::Percentile, 50.0),
            (ConditionalFormatType::Highest, 0.0),
        ])
    } else {
        Ok(vec![
            (ConditionalFormatType::Lowest, 0.0),
            (ConditionalFormatType::Highest, 0.0),
        ])
    }
}

pub(crate) fn conditional_format_style(
    input: &Value,
    range_text: &str,
) -> Result<Format, ArtifactError> {
    let format_value = input.get("format").cloned().unwrap_or_else(|| json!({}));
    let format_input: FormatInput = serde_json::from_value(json!({
        "range": range_text,
        "font": format_value.get("font"),
        "fill": format_value.get("fill"),
        "number_format": format_value.get("numberFormat"),
        "borders": format_value.get("borders"),
    }))
    .map_err(|error| ArtifactError::new("invalid_conditional_format", error.to_string()))?;
    build_format(&format_input)
}

pub(crate) fn write_conditional_format(
    worksheet: &mut rust_xlsxwriter::Worksheet,
    input: &Value,
) -> Result<(), ArtifactError> {
    let range_text = input.get("range").and_then(Value::as_str).ok_or_else(|| {
        ArtifactError::new(
            "invalid_conditional_format",
            "conditional format range is required",
        )
    })?;
    let range = parse_a1_range(range_text)?;
    let rule_type = input
        .get("ruleType")
        .and_then(Value::as_str)
        .unwrap_or("cellIs");
    if rule_type == "timePeriod" {
        let period = input
            .get("timePeriod")
            .and_then(Value::as_str)
            .ok_or_else(|| {
                ArtifactError::new("invalid_conditional_format", "timePeriod value is required")
            })?;
        let date_rule = match period {
            "yesterday" => ConditionalFormatDateRule::Yesterday,
            "today" => ConditionalFormatDateRule::Today,
            "tomorrow" => ConditionalFormatDateRule::Tomorrow,
            "last7Days" => ConditionalFormatDateRule::Last7Days,
            "lastWeek" => ConditionalFormatDateRule::LastWeek,
            "thisWeek" => ConditionalFormatDateRule::ThisWeek,
            "nextWeek" => ConditionalFormatDateRule::NextWeek,
            "lastMonth" => ConditionalFormatDateRule::LastMonth,
            "thisMonth" => ConditionalFormatDateRule::ThisMonth,
            "nextMonth" => ConditionalFormatDateRule::NextMonth,
            _ => {
                return Err(ArtifactError::new(
                    "invalid_conditional_format",
                    format!("unsupported timePeriod: {period}"),
                ));
            }
        };
        let rule = ConditionalFormatDate::new()
            .set_rule(date_rule)
            .set_format(conditional_format_style(input, range_text)?);
        return worksheet
            .add_conditional_format(
                range.first_row,
                range.first_col,
                range.last_row,
                range.last_col,
                &rule,
            )
            .map(|_| ())
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()));
    }
    if matches!(rule_type, "duplicateValues" | "uniqueValues") {
        let mut rule = ConditionalFormatDuplicate::new();
        if rule_type == "uniqueValues" {
            rule = rule.invert();
        }
        rule = rule.set_format(conditional_format_style(input, range_text)?);
        return worksheet
            .add_conditional_format(
                range.first_row,
                range.first_col,
                range.last_row,
                range.last_col,
                &rule,
            )
            .map(|_| ())
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()));
    }
    if matches!(rule_type, "containsBlanks" | "notContainsBlanks") {
        let mut rule = ConditionalFormatBlank::new();
        if rule_type == "notContainsBlanks" {
            rule = rule.invert();
        }
        rule = rule.set_format(conditional_format_style(input, range_text)?);
        return worksheet
            .add_conditional_format(
                range.first_row,
                range.first_col,
                range.last_row,
                range.last_col,
                &rule,
            )
            .map(|_| ())
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()));
    }
    if matches!(rule_type, "containsErrors" | "notContainsErrors") {
        let mut rule = ConditionalFormatError::new();
        if rule_type == "notContainsErrors" {
            rule = rule.invert();
        }
        rule = rule.set_format(conditional_format_style(input, range_text)?);
        return worksheet
            .add_conditional_format(
                range.first_row,
                range.first_col,
                range.last_row,
                range.last_col,
                &rule,
            )
            .map(|_| ())
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()));
    }
    if rule_type == "top10" {
        let rank = conditional_option_u64(input, "rank", 10)?;
        let percent = conditional_option_bool(input, "percent", false)?;
        let bottom = conditional_option_bool(input, "bottom", false)?;
        let maximum = if percent { 100 } else { 1000 };
        if rank == 0 || rank > maximum {
            return Err(ArtifactError::new(
                "invalid_conditional_format",
                format!("top10 rank must be from 1 through {maximum}"),
            ));
        }
        let rank = rank as u16;
        let rule_type = match (bottom, percent) {
            (false, false) => ConditionalFormatTopRule::Top(rank),
            (true, false) => ConditionalFormatTopRule::Bottom(rank),
            (false, true) => ConditionalFormatTopRule::TopPercent(rank),
            (true, true) => ConditionalFormatTopRule::BottomPercent(rank),
        };
        let rule = ConditionalFormatTop::new()
            .set_rule(rule_type)
            .set_format(conditional_format_style(input, range_text)?);
        return worksheet
            .add_conditional_format(
                range.first_row,
                range.first_col,
                range.last_row,
                range.last_col,
                &rule,
            )
            .map(|_| ())
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()));
    }
    if rule_type == "aboveAverage" {
        let above = conditional_option_bool(input, "aboveAverage", true)?;
        let equal = conditional_option_bool(input, "equalAverage", false)?;
        let std_dev = conditional_option_u64(input, "stdDev", 0)?;
        let average_rule = match (std_dev, above, equal) {
            (0, true, false) => ConditionalFormatAverageRule::AboveAverage,
            (0, false, false) => ConditionalFormatAverageRule::BelowAverage,
            (0, true, true) => ConditionalFormatAverageRule::EqualOrAboveAverage,
            (0, false, true) => ConditionalFormatAverageRule::EqualOrBelowAverage,
            (1, true, false) => ConditionalFormatAverageRule::OneStandardDeviationAbove,
            (1, false, false) => ConditionalFormatAverageRule::OneStandardDeviationBelow,
            (2, true, false) => ConditionalFormatAverageRule::TwoStandardDeviationsAbove,
            (2, false, false) => ConditionalFormatAverageRule::TwoStandardDeviationsBelow,
            (3, true, false) => ConditionalFormatAverageRule::ThreeStandardDeviationsAbove,
            (3, false, false) => ConditionalFormatAverageRule::ThreeStandardDeviationsBelow,
            _ => {
                return Err(ArtifactError::new(
                    "invalid_conditional_format",
                    "invalid aboveAverage options",
                ));
            }
        };
        let rule = ConditionalFormatAverage::new()
            .set_rule(average_rule)
            .set_format(conditional_format_style(input, range_text)?);
        return worksheet
            .add_conditional_format(
                range.first_row,
                range.first_col,
                range.last_row,
                range.last_col,
                &rule,
            )
            .map(|_| ())
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()));
    }
    if matches!(
        rule_type,
        "containsText" | "notContainsText" | "beginsWith" | "endsWith"
    ) {
        let text = input.get("text").and_then(Value::as_str).ok_or_else(|| {
            ArtifactError::new(
                "invalid_conditional_format",
                "text conditional format requires text",
            )
        })?;
        if text.chars().count() > 255 {
            return Err(ArtifactError::new(
                "invalid_conditional_format",
                "conditional format text exceeds 255 characters",
            ));
        }
        let text_rule = match rule_type {
            "containsText" => ConditionalFormatTextRule::Contains(text.to_string()),
            "notContainsText" => ConditionalFormatTextRule::DoesNotContain(text.to_string()),
            "beginsWith" => ConditionalFormatTextRule::BeginsWith(text.to_string()),
            "endsWith" => ConditionalFormatTextRule::EndsWith(text.to_string()),
            _ => unreachable!(),
        };
        let rule = ConditionalFormatText::new()
            .set_rule(text_rule)
            .set_format(conditional_format_style(input, range_text)?);
        return worksheet
            .add_conditional_format(
                range.first_row,
                range.first_col,
                range.last_row,
                range.last_col,
                &rule,
            )
            .map(|_| ())
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()));
    }
    if rule_type == "formula" {
        let expression = input
            .get("formula")
            .and_then(Value::as_str)
            .ok_or_else(|| {
                ArtifactError::new(
                    "invalid_conditional_format",
                    "conditional format formula is required",
                )
            })?;
        let formula = expression.strip_prefix('=').unwrap_or(expression);
        if formula.trim().is_empty() || expression.len() > 8192 {
            return Err(ArtifactError::new(
                "invalid_conditional_format",
                "conditional format formula is empty or too long",
            ));
        }
        let rule = ConditionalFormatFormula::new()
            .set_rule(Formula::new(formula))
            .set_format(conditional_format_style(input, range_text)?);
        return worksheet
            .add_conditional_format(
                range.first_row,
                range.first_col,
                range.last_row,
                range.last_col,
                &rule,
            )
            .map(|_| ())
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()));
    }
    if rule_type == "iconSet" {
        let icon_name = input
            .get("iconSet")
            .or_else(|| input.get("iconType"))
            .and_then(Value::as_str)
            .ok_or_else(|| {
                ArtifactError::new("invalid_conditional_format", "iconSet name is required")
            })?;
        let icon_type = match icon_name {
            "3Arrows" => ConditionalFormatIconType::ThreeArrows,
            "4Arrows" => ConditionalFormatIconType::FourArrows,
            "5Arrows" => ConditionalFormatIconType::FiveArrows,
            "3ArrowsGray" => ConditionalFormatIconType::ThreeArrowsGray,
            "4ArrowsGray" => ConditionalFormatIconType::FourArrowsGray,
            "5ArrowsGray" => ConditionalFormatIconType::FiveArrowsGray,
            "3TrafficLights1" => ConditionalFormatIconType::ThreeTrafficLights,
            "3Signs" => ConditionalFormatIconType::ThreeSigns,
            "4RedToBlack" => ConditionalFormatIconType::FourRedToBlack,
            "3TrafficLights2" => ConditionalFormatIconType::ThreeTrafficLightsWithRim,
            "4TrafficLights" => ConditionalFormatIconType::FourTrafficLights,
            "3Symbols" => ConditionalFormatIconType::ThreeSymbolsCircled,
            "3Flags" => ConditionalFormatIconType::ThreeFlags,
            "3Symbols2" => ConditionalFormatIconType::ThreeSymbols,
            "5Quarters" => ConditionalFormatIconType::FiveQuadrants,
            "4Rating" => ConditionalFormatIconType::FourHistograms,
            "5Rating" => ConditionalFormatIconType::FiveHistograms,
            "threeArrows" => ConditionalFormatIconType::ThreeArrows,
            "threeArrowsGray" => ConditionalFormatIconType::ThreeArrowsGray,
            "threeFlags" => ConditionalFormatIconType::ThreeFlags,
            "threeTrafficLights" => ConditionalFormatIconType::ThreeTrafficLights,
            "threeTrafficLightsWithRim" => ConditionalFormatIconType::ThreeTrafficLightsWithRim,
            "threeSigns" => ConditionalFormatIconType::ThreeSigns,
            "threeSymbolsCircled" => ConditionalFormatIconType::ThreeSymbolsCircled,
            "threeSymbols" => ConditionalFormatIconType::ThreeSymbols,
            "threeStars" => ConditionalFormatIconType::ThreeStars,
            "threeTriangles" => ConditionalFormatIconType::ThreeTriangles,
            "fourArrows" => ConditionalFormatIconType::FourArrows,
            "fourArrowsGray" => ConditionalFormatIconType::FourArrowsGray,
            "fourRedToBlack" => ConditionalFormatIconType::FourRedToBlack,
            "fourHistograms" => ConditionalFormatIconType::FourHistograms,
            "fourTrafficLights" => ConditionalFormatIconType::FourTrafficLights,
            "fiveArrows" => ConditionalFormatIconType::FiveArrows,
            "fiveArrowsGray" => ConditionalFormatIconType::FiveArrowsGray,
            "fiveHistograms" => ConditionalFormatIconType::FiveHistograms,
            "fiveQuadrants" => ConditionalFormatIconType::FiveQuadrants,
            "fiveBoxes" => ConditionalFormatIconType::FiveBoxes,
            _ => {
                return Err(ArtifactError::new(
                    "invalid_conditional_format",
                    format!("unsupported icon set: {icon_name}"),
                ));
            }
        };
        let is_codex_shape = input.get("iconSet").is_some();
        let show_value = if is_codex_shape {
            conditional_option_bool(input, "showValue", true)?
        } else {
            !conditional_option_bool(input, "iconOnly", false)?
        };
        let reverse = conditional_option_bool(input, "reverse", false)?;
        let expected_thresholds = icon_name
            .chars()
            .next()
            .and_then(|value| value.to_digit(10))
            .map(|count| count as usize)
            .or_else(|| {
                if icon_name.starts_with("three") {
                    Some(3)
                } else if icon_name.starts_with("four") {
                    Some(4)
                } else if icon_name.starts_with("five") {
                    Some(5)
                } else {
                    None
                }
            })
            .ok_or_else(|| {
                ArtifactError::new(
                    "invalid_conditional_format",
                    "icon set name must identify a three-, four-, or five-icon family",
                )
            })?;
        let mut rule = ConditionalFormatIconSet::new()
            .set_icon_type(icon_type)
            .show_icons_only(!show_value)
            .reverse_icons(reverse);
        if let Some(thresholds) = input.get("thresholds") {
            let thresholds = thresholds.as_array().ok_or_else(|| {
                ArtifactError::new(
                    "invalid_conditional_format",
                    "iconSet thresholds must be an array",
                )
            })?;
            if thresholds.len() != expected_thresholds {
                return Err(ArtifactError::new(
                    "invalid_conditional_format",
                    format!("iconSet requires {expected_thresholds} thresholds"),
                ));
            }
            let icons = thresholds
                .iter()
                .map(|threshold| {
                    let (kind, value) = parse_conditional_threshold(threshold)?;
                    Ok(ConditionalFormatCustomIcon::new().set_rule(kind, value))
                })
                .collect::<Result<Vec<_>, ArtifactError>>()?;
            rule = rule.set_icons(&icons);
        }
        return worksheet
            .add_conditional_format(
                range.first_row,
                range.first_col,
                range.last_row,
                range.last_col,
                &rule,
            )
            .map(|_| ())
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()));
    }
    if rule_type == "colorScale" {
        let legacy_colors;
        let colors = if let Some(colors) = input.get("colors").and_then(Value::as_array) {
            colors
        } else {
            legacy_colors = vec![
                input.get("minColor").cloned().unwrap_or(Value::Null),
                input.get("midColor").cloned().unwrap_or(Value::Null),
                input.get("maxColor").cloned().unwrap_or(Value::Null),
            ];
            &legacy_colors
        };
        if !matches!(colors.len(), 2 | 3) {
            return Err(ArtifactError::new(
                "invalid_conditional_format",
                "colorScale requires two or three colors",
            ));
        }
        let colors = colors
            .iter()
            .map(|value| {
                value
                    .as_str()
                    .ok_or_else(|| {
                        ArtifactError::new(
                            "invalid_conditional_format",
                            "colorScale colors must be strings",
                        )
                    })
                    .and_then(parse_color)
            })
            .collect::<Result<Vec<_>, _>>()?;
        let thresholds =
            conditional_thresholds(input.get("thresholds"), colors.len(), colors.len() == 3)?;
        return if colors.len() == 2 {
            let (min_type, min_value) = thresholds[0];
            let (max_type, max_value) = thresholds[1];
            let rule = ConditionalFormat2ColorScale::new()
                .set_minimum(min_type, min_value)
                .set_maximum(max_type, max_value)
                .set_minimum_color(colors[0])
                .set_maximum_color(colors[1]);
            worksheet.add_conditional_format(
                range.first_row,
                range.first_col,
                range.last_row,
                range.last_col,
                &rule,
            )
        } else {
            let (min_type, min_value) = thresholds[0];
            let (mid_type, mid_value) = thresholds[1];
            let (max_type, max_value) = thresholds[2];
            let rule = ConditionalFormat3ColorScale::new()
                .set_minimum(min_type, min_value)
                .set_midpoint(mid_type, mid_value)
                .set_maximum(max_type, max_value)
                .set_minimum_color(colors[0])
                .set_midpoint_color(colors[1])
                .set_maximum_color(colors[2]);
            worksheet.add_conditional_format(
                range.first_row,
                range.first_col,
                range.last_row,
                range.last_col,
                &rule,
            )
        }
        .map(|_| ())
        .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()));
    }
    if rule_type == "dataBar" {
        let color = input
            .get("color")
            .and_then(Value::as_str)
            .map(parse_color)
            .transpose()?;
        let show_value = conditional_option_bool(input, "showValue", true)?;
        let gradient = conditional_option_bool(input, "gradient", true)?;
        let thresholds = conditional_thresholds(input.get("thresholds"), 2, false)?;
        let mut rule = ConditionalFormatDataBar::new()
            .set_bar_only(!show_value)
            .set_solid_fill(!gradient)
            .set_minimum(thresholds[0].0, thresholds[0].1)
            .set_maximum(thresholds[1].0, thresholds[1].1);
        if let Some(color) = color {
            rule = rule.set_fill_color(color);
        }
        return worksheet
            .add_conditional_format(
                range.first_row,
                range.first_col,
                range.last_row,
                range.last_col,
                &rule,
            )
            .map(|_| ())
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()));
    }
    if rule_type != "cellIs" {
        return Err(ArtifactError::new(
            "unsupported_conditional_format",
            format!("unsupported conditional format type: {rule_type}"),
        ));
    }
    let operator = input
        .get("operator")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let first = input
        .get("formula")
        .and_then(Value::as_f64)
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_conditional_format",
                "conditional formula must be numeric",
            )
        })?;
    let second = input.get("formula2").and_then(Value::as_f64);
    let rule = match (operator, second) {
        ("between", Some(second)) => ConditionalFormatCellRule::Between(first, second),
        ("notBetween", Some(second)) => ConditionalFormatCellRule::NotBetween(first, second),
        ("equal", _) => ConditionalFormatCellRule::EqualTo(first),
        ("notEqual", _) => ConditionalFormatCellRule::NotEqualTo(first),
        ("greaterThan", _) => ConditionalFormatCellRule::GreaterThan(first),
        ("greaterThanOrEqual", _) => ConditionalFormatCellRule::GreaterThanOrEqualTo(first),
        ("lessThan", _) => ConditionalFormatCellRule::LessThan(first),
        ("lessThanOrEqual", _) => ConditionalFormatCellRule::LessThanOrEqualTo(first),
        _ => {
            return Err(ArtifactError::new(
                "invalid_conditional_format",
                format!("unsupported conditional format operator: {operator}"),
            ));
        }
    };
    if matches!(operator, "between" | "notBetween") && second.is_none() {
        return Err(ArtifactError::new(
            "invalid_conditional_format",
            "between rules require formula2",
        ));
    }
    let format = conditional_format_style(input, range_text)?;
    let conditional = ConditionalFormatCell::new()
        .set_rule(rule)
        .set_format(format);
    worksheet
        .add_conditional_format(
            range.first_row,
            range.first_col,
            range.last_row,
            range.last_col,
            &conditional,
        )
        .map(|_| ())
        .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))
}
