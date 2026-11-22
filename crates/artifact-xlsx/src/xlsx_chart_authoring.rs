use super::*;

pub(super) fn chart_type(value: &str) -> Result<ChartType, ArtifactError> {
    match value {
        "area" => Ok(ChartType::Area),
        "areaStacked" => Ok(ChartType::AreaStacked),
        "areaPercentStacked" => Ok(ChartType::AreaPercentStacked),
        "column" => Ok(ChartType::Column),
        "columnStacked" => Ok(ChartType::ColumnStacked),
        "columnPercentStacked" => Ok(ChartType::ColumnPercentStacked),
        "bar" => Ok(ChartType::Bar),
        "barStacked" => Ok(ChartType::BarStacked),
        "barPercentStacked" => Ok(ChartType::BarPercentStacked),
        "line" => Ok(ChartType::Line),
        "lineStacked" => Ok(ChartType::LineStacked),
        "linePercentStacked" => Ok(ChartType::LinePercentStacked),
        "pie" => Ok(ChartType::Pie),
        "doughnut" => Ok(ChartType::Doughnut),
        "radar" => Ok(ChartType::Radar),
        "radarWithMarkers" => Ok(ChartType::RadarWithMarkers),
        "radarFilled" => Ok(ChartType::RadarFilled),
        "scatter" => Ok(ChartType::Scatter),
        "scatterStraight" => Ok(ChartType::ScatterStraight),
        "scatterStraightWithMarkers" => Ok(ChartType::ScatterStraightWithMarkers),
        "scatterSmooth" => Ok(ChartType::ScatterSmooth),
        "scatterSmoothWithMarkers" => Ok(ChartType::ScatterSmoothWithMarkers),
        "bubble" => Ok(ChartType::Scatter),
        "stock" => Ok(ChartType::Stock),
        _ => Err(ArtifactError::new(
            "unsupported_chart_type",
            format!("unsupported chart type: {value}"),
        )),
    }
}

fn chart_data_label_position(value: &str) -> Result<ChartDataLabelPosition, ArtifactError> {
    Ok(match value {
        "default" => ChartDataLabelPosition::Default,
        "center" => ChartDataLabelPosition::Center,
        "right" => ChartDataLabelPosition::Right,
        "left" => ChartDataLabelPosition::Left,
        "above" => ChartDataLabelPosition::Above,
        "below" => ChartDataLabelPosition::Below,
        "insideBase" => ChartDataLabelPosition::InsideBase,
        "insideEnd" => ChartDataLabelPosition::InsideEnd,
        "outsideEnd" => ChartDataLabelPosition::OutsideEnd,
        "bestFit" => ChartDataLabelPosition::BestFit,
        _ => {
            return Err(ArtifactError::new(
                "invalid_chart",
                "data label position is unsupported",
            ));
        }
    })
}

fn chart_line_dash_type(value: &str) -> Result<ChartLineDashType, ArtifactError> {
    Ok(match value {
        "solid" => ChartLineDashType::Solid,
        "roundDot" => ChartLineDashType::RoundDot,
        "squareDot" => ChartLineDashType::SquareDot,
        "dash" => ChartLineDashType::Dash,
        "dashDot" => ChartLineDashType::DashDot,
        "longDash" => ChartLineDashType::LongDash,
        "longDashDot" => ChartLineDashType::LongDashDot,
        "longDashDotDot" => ChartLineDashType::LongDashDotDot,
        _ => {
            return Err(ArtifactError::new(
                "invalid_chart",
                "series line dashType is unsupported",
            ));
        }
    })
}

pub(super) fn chart_range(sheet_name: &str, reference: &str) -> String {
    if reference.contains('!') {
        reference.to_owned()
    } else {
        format!("{}!{}", sheet_name, reference)
    }
}

pub(super) struct ChartWriteOutput {
    pub chart_count: usize,
    pub bubble_patches: Vec<(usize, String, Vec<String>)>,
}

pub(super) fn write_sheet_charts(
    worksheet: &mut Worksheet,
    sheet_input: &SheetInput,
    chart_offset: usize,
) -> Result<ChartWriteOutput, ArtifactError> {
    let mut bubble_patches = Vec::new();
    for (chart_index, chart_input) in sheet_input.charts.iter().enumerate() {
        if chart_input.series.is_empty() {
            return Err(ArtifactError::new(
                "invalid_chart",
                "chart must contain at least one series",
            ));
        }
        if chart_input.chart_type == "stock" && ![3, 4].contains(&chart_input.series.len()) {
            return Err(ArtifactError::new(
                "invalid_chart",
                "stock charts require three or four series in high-low-close or open-high-low-close order",
            ));
        }
        if chart_input.chart_type == "stock" {
            let first_category = chart_input.series[0]
                .categories
                .replace('$', "")
                .to_ascii_lowercase();
            let category_range = parse_a1_range(&chart_input.series[0].categories)?;
            let category_points = u64::from(category_range.last_row - category_range.first_row + 1)
                * u64::from(category_range.last_col - category_range.first_col + 1);
            if category_range.first_row != category_range.last_row
                && category_range.first_col != category_range.last_col
            {
                return Err(ArtifactError::new(
                    "invalid_chart",
                    "stock chart categories must be a single row or column",
                ));
            }
            for series in &chart_input.series {
                if series.categories.replace('$', "").to_ascii_lowercase() != first_category {
                    return Err(ArtifactError::new(
                        "invalid_chart",
                        "stock chart series must use the same category range",
                    ));
                }
                let values_range = parse_a1_range(&series.values)?;
                let value_points = u64::from(values_range.last_row - values_range.first_row + 1)
                    * u64::from(values_range.last_col - values_range.first_col + 1);
                if value_points != category_points {
                    return Err(ArtifactError::new(
                        "invalid_chart",
                        "stock chart value ranges must match the category point count",
                    ));
                }
            }
        }
        if chart_input.chart_type == "bubble" {
            for series in &chart_input.series {
                let bubble_sizes = series.bubble_sizes.as_deref().ok_or_else(|| {
                    ArtifactError::new(
                        "invalid_chart",
                        "bubble chart series require a bubbleSizes range",
                    )
                })?;
                let categories = parse_a1_range(&series.categories)?;
                let values = parse_a1_range(&series.values)?;
                let sizes = parse_a1_range(bubble_sizes)?;
                let points = |range: CellRange| {
                    u64::from(range.last_row - range.first_row + 1)
                        * u64::from(range.last_col - range.first_col + 1)
                };
                if points(categories) != points(values) || points(categories) != points(sizes) {
                    return Err(ArtifactError::new(
                        "invalid_chart",
                        "bubble X, Y, and size ranges must have matching point counts",
                    ));
                }
            }
        } else if chart_input
            .series
            .iter()
            .any(|series| series.bubble_sizes.is_some())
        {
            return Err(ArtifactError::new(
                "invalid_chart",
                "bubbleSizes is only valid for bubble charts",
            ));
        }
        let position = parse_a1_range(&chart_input.position)?;
        let mut chart = Chart::new(chart_type(&chart_input.chart_type)?);
        let data_label = if let Some(labels) = &chart_input.data_labels {
            if !(labels.show_value
                || labels.show_category_name
                || labels.show_series_name
                || labels.show_percentage)
            {
                return Err(ArtifactError::new(
                    "invalid_chart",
                    "dataLabels must enable at least one label value",
                ));
            }
            if labels.show_percentage
                && !matches!(chart_input.chart_type.as_str(), "pie" | "doughnut")
            {
                return Err(ArtifactError::new(
                    "invalid_chart",
                    "percentage labels are supported only for pie and doughnut charts",
                ));
            }
            if labels
                .number_format_code
                .as_ref()
                .is_some_and(|format| format.is_empty() || format.len() > 255)
            {
                return Err(ArtifactError::new(
                    "invalid_chart",
                    "data label numberFormatCode must contain 1 through 255 characters",
                ));
            }
            let mut label = ChartDataLabel::new();
            if labels.show_value {
                label.show_value();
            }
            if labels.show_category_name {
                label.show_category_name();
            }
            if labels.show_series_name {
                label.show_series_name();
            }
            if labels.show_percentage {
                label.show_percentage();
            }
            if let Some(position) = &labels.position {
                label.set_position(chart_data_label_position(position)?);
            }
            if let Some(separator) = &labels.separator {
                let mut characters = separator.chars();
                let Some(character) = characters.next().filter(|_| characters.next().is_none())
                else {
                    return Err(ArtifactError::new(
                        "invalid_chart",
                        "data label separator must be one character",
                    ));
                };
                if ![',', ';', '.', ' ', '\n'].contains(&character) {
                    return Err(ArtifactError::new(
                        "invalid_chart",
                        "data label separator is unsupported",
                    ));
                }
                label.set_separator(character);
            }
            if let Some(format) = &labels.number_format_code {
                label.set_num_format(format);
            }
            Some(label)
        } else {
            None
        };
        if let Some(title) = &chart_input.title {
            chart.title().set_name(title);
        }
        if let Some(style) = &chart_input.title_text_style {
            if chart_input.title.as_deref().is_none_or(str::is_empty) {
                return Err(ArtifactError::new(
                    "invalid_chart",
                    "set a chart title before applying titleTextStyle",
                ));
            }
            chart.title().set_font(&build_chart_font(style)?);
        }
        if let Some(title) = &chart_input.x_axis_title {
            chart.x_axis().set_name(title);
        }
        if let Some(title) = &chart_input.y_axis_title {
            chart.y_axis().set_name(title);
        }
        if let Some(legend) = &chart_input.legend {
            if !legend.visible {
                chart.legend().set_hidden();
            }
            if let Some(position) = &legend.position {
                let position = match position.as_str() {
                    "top" => ChartLegendPosition::Top,
                    "bottom" => ChartLegendPosition::Bottom,
                    "left" => ChartLegendPosition::Left,
                    "right" => ChartLegendPosition::Right,
                    "topRight" => ChartLegendPosition::TopRight,
                    _ => {
                        return Err(ArtifactError::new(
                            "invalid_chart",
                            "legend position is unsupported",
                        ));
                    }
                };
                chart.legend().set_position(position);
            }
            if let Some(style) = &legend.text_style {
                chart.legend().set_font(&build_chart_font(style)?);
            }
        }
        if let Some(axis) = &chart_input.x_axis {
            if axis.minimum_scale.is_some()
                || axis.maximum_scale.is_some()
                || axis.major_unit.is_some()
            {
                return Err(ArtifactError::new(
                    "unsupported_chart_option",
                    "scale bounds and majorUnit are supported only for value axes",
                ));
            }
            if axis.number_format_source_linked == Some(true) && axis.number_format_code.is_some() {
                return Err(ArtifactError::new(
                    "unsupported_chart_option",
                    "custom axis number formats cannot be linked to the source",
                ));
            }
            if let Some(format) = &axis.number_format_code {
                if format.is_empty() || format.len() > 255 {
                    return Err(ArtifactError::new(
                        "invalid_chart",
                        "axis numberFormatCode must contain 1 through 255 characters",
                    ));
                }
                chart.x_axis().set_num_format(format);
            }
            if let Some(interval) = axis.tick_label_interval {
                if interval == 0 {
                    return Err(ArtifactError::new(
                        "invalid_chart",
                        "axis tickLabelInterval must be greater than zero",
                    ));
                }
                chart.x_axis().set_label_interval(interval);
            }
            if let Some(style) = &axis.text_style {
                chart.x_axis().set_font(&build_chart_font(style)?);
            }
        }
        if let Some(axis) = &chart_input.y_axis {
            if matches!((axis.minimum_scale, axis.maximum_scale), (Some(min), Some(max)) if min >= max)
            {
                return Err(ArtifactError::new(
                    "invalid_chart",
                    "axis minimumScale must be less than maximumScale",
                ));
            }
            if axis
                .major_unit
                .is_some_and(|unit| !unit.is_finite() || unit <= 0.0)
            {
                return Err(ArtifactError::new(
                    "invalid_chart",
                    "axis majorUnit must be a finite positive number",
                ));
            }
            if axis.number_format_source_linked == Some(true) && axis.number_format_code.is_some() {
                return Err(ArtifactError::new(
                    "unsupported_chart_option",
                    "custom axis number formats cannot be linked to the source",
                ));
            }
            if let Some(format) = &axis.number_format_code {
                if format.is_empty() || format.len() > 255 {
                    return Err(ArtifactError::new(
                        "invalid_chart",
                        "axis numberFormatCode must contain 1 through 255 characters",
                    ));
                }
                chart.y_axis().set_num_format(format);
            }
            if let Some(minimum) = axis.minimum_scale {
                if !minimum.is_finite() {
                    return Err(ArtifactError::new(
                        "invalid_chart",
                        "axis minimumScale must be finite",
                    ));
                }
                chart.y_axis().set_min(minimum);
            }
            if let Some(maximum) = axis.maximum_scale {
                if !maximum.is_finite() {
                    return Err(ArtifactError::new(
                        "invalid_chart",
                        "axis maximumScale must be finite",
                    ));
                }
                chart.y_axis().set_max(maximum);
            }
            if let Some(major_unit) = axis.major_unit {
                chart.y_axis().set_major_unit(major_unit);
            }
            if axis.tick_label_interval.is_some() {
                return Err(ArtifactError::new(
                    "unsupported_chart_option",
                    "tickLabelInterval is supported only for category axes",
                ));
            }
            if let Some(style) = &axis.text_style {
                chart.y_axis().set_font(&build_chart_font(style)?);
            }
        }
        for series_input in &chart_input.series {
            let categories = chart_range(&sheet_input.name, &series_input.categories);
            let values = chart_range(&sheet_input.name, &series_input.values);
            let series = chart
                .add_series()
                .set_categories(&categories)
                .set_values(&values);
            if let Some(name) = &series_input.name {
                series.set_name(name.as_str());
            }
            let mut series_format = ChartFormat::new();
            let mut has_series_format = false;
            if let Some(fill) = &series_input.fill {
                let mut solid_fill = ChartSolidFill::new();
                solid_fill.set_color(parse_color(fill)?);
                series_format.set_solid_fill(&solid_fill);
                has_series_format = true;
            }
            if let Some(style) = &series_input.line {
                if style.fill.is_none()
                    && style.style.is_none()
                    && style.color.is_none()
                    && style.width.is_none()
                    && style.dash_type.is_none()
                {
                    return Err(ArtifactError::new(
                        "invalid_chart",
                        "series line requires at least one option",
                    ));
                }
                let mut line = ChartLine::new();
                if let Some(color) = style.fill.as_ref().or(style.color.as_ref()) {
                    line.set_color(parse_color(color)?);
                }
                if let Some(width) = style.width {
                    let quarter_points = width * 4.0;
                    if !width.is_finite()
                        || !(0.25..=1584.0).contains(&width)
                        || (quarter_points - quarter_points.round()).abs() > 1e-8
                    {
                        return Err(ArtifactError::new(
                            "invalid_chart",
                            "series line width must use 0.25 point increments from 0.25 through 1584",
                        ));
                    }
                    line.set_width(width);
                }
                if let Some(dash_type) = &style.dash_type {
                    line.set_dash_type(chart_line_dash_type(dash_type)?);
                } else if let Some(style) = &style.style {
                    line.set_dash_type(chart_line_dash_type(match style.as_str() {
                        "solid" => "solid",
                        "dashed" => "dash",
                        _ => {
                            return Err(ArtifactError::new(
                                "invalid_chart",
                                "series line style must be solid or dashed",
                            ));
                        }
                    })?);
                }
                series_format.set_line(&line);
                has_series_format = true;
            }
            if has_series_format {
                series.set_format(&mut series_format);
            }
            if let Some(label) = &data_label {
                series.set_data_label(label);
            }
        }
        chart
            .set_width(u32::from(position.last_col - position.first_col + 1) * 64)
            .set_height(u32::from(position.last_row - position.first_row + 1) * 20);
        worksheet
            .insert_chart(position.first_row, position.first_col, &chart)
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
        if chart_input.chart_type == "bubble" {
            bubble_patches.push((
                chart_offset + chart_index + 1,
                sheet_input.name.clone(),
                chart_input
                    .series
                    .iter()
                    .map(|series| {
                        series
                            .bubble_sizes
                            .as_deref()
                            .unwrap_or_default()
                            .to_owned()
                    })
                    .collect(),
            ));
        }
    }
    Ok(ChartWriteOutput {
        chart_count: sheet_input.charts.len(),
        bubble_patches,
    })
}
