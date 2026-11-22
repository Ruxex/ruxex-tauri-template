use super::*;

pub fn read_xlsx_array_formulas(xml: &str) -> Option<Vec<Value>> {
    let mut formulas = Vec::new();
    let mut ranges = Vec::new();

    for cell_xml in xml_blocks(xml, "c") {
        let attributes = ooxml::elements(cell_xml, "c").into_iter().next()?;
        let cell = attributes.get("r")?;
        if attributes.get("cm").is_some_and(|value| value == "1") {
            continue;
        }
        let Some(formula_xml) = xml_blocks(cell_xml, "f").into_iter().find(|formula| {
            ooxml::elements(formula, "f")
                .first()
                .is_some_and(|attributes| attributes.get("t").is_some_and(|kind| kind == "array"))
        }) else {
            continue;
        };
        let formula_attributes = ooxml::elements(formula_xml, "f").into_iter().next()?;
        let range = formula_attributes.get("ref")?.clone();
        let bounds = parse_a1_range(&range).ok()?;
        let anchor = parse_a1_range(cell).ok()?;
        let formula_open_end = formula_xml.find('>')?;
        let formula_close_start =
            formula_xml[formula_open_end + 1..].find("</f>")? + formula_open_end + 1;
        let expression =
            decode_xml_attribute(&formula_xml[formula_open_end + 1..formula_close_start]);
        let cell_count = (u64::from(bounds.last_row) - u64::from(bounds.first_row) + 1)
            .checked_mul(u64::from(bounds.last_col) - u64::from(bounds.first_col) + 1)?;
        if expression.trim().is_empty()
            || anchor.first_row != anchor.last_row
            || anchor.first_col != anchor.last_col
            || anchor.first_row != bounds.first_row
            || anchor.first_col != bounds.first_col
            || cell_count > 100_000
        {
            return None;
        }
        if ranges.iter().any(|existing: &CellRange| {
            bounds.first_row <= existing.last_row
                && bounds.last_row >= existing.first_row
                && bounds.first_col <= existing.last_col
                && bounds.last_col >= existing.first_col
        }) {
            return None;
        }
        ranges.push(bounds);
        formulas.push(json!({
            "cell": cell,
            "range": range,
            "attributes": formula_attributes,
        }));
    }
    Some(formulas)
}

pub(super) fn array_formula_extent(formulas: &[Value]) -> Option<(usize, usize)> {
    formulas
        .iter()
        .try_fold((0, 0), |(rows, columns), formula| {
            let range = formula.get("range")?.as_str()?;
            let bounds = parse_a1_range(range).ok()?;
            Some((
                rows.max(bounds.last_row as usize + 1),
                columns.max(bounds.last_col as usize + 1),
            ))
        })
}
