use super::*;

#[derive(Clone)]
struct SharedFormulaCell {
    address: String,
    id: String,
    formula: String,
    range: Option<String>,
}

pub(crate) fn expand_shared_formula_groups(xml: &str) -> Option<BTreeMap<String, String>> {
    let mut records = Vec::new();
    let mut masters = BTreeMap::<String, (String, String, CellRange)>::new();

    for cell_xml in xml_blocks(xml, "c") {
        let attributes = ooxml::elements(cell_xml, "c").into_iter().next()?;
        let address = attributes.get("r")?.clone();
        let Some(formula_xml) = xml_blocks(cell_xml, "f").into_iter().next() else {
            continue;
        };
        let formula_attributes = ooxml::elements(formula_xml, "f").into_iter().next()?;
        if formula_attributes.get("t").map(String::as_str) != Some("shared") {
            continue;
        }
        let id = formula_attributes.get("si")?.clone();
        let formula = formula_xml
            .find('>')
            .and_then(|open_end| {
                formula_xml[open_end + 1..]
                    .find("</f>")
                    .map(|end| open_end + 1 + end)
            })
            .map(|close_start| {
                decode_xml_attribute(&formula_xml[formula_xml.find('>').unwrap() + 1..close_start])
            })
            .unwrap_or_default();
        let range = formula_attributes.get("ref").cloned();
        if !formula.is_empty() {
            let shared_range = parse_a1_range(range.as_deref()?).ok()?;
            let master_cell = parse_a1_range(&address).ok()?;
            if master_cell.first_row != master_cell.last_row
                || master_cell.first_col != master_cell.last_col
                || shared_range.first_row != master_cell.first_row
                || shared_range.first_col != master_cell.first_col
                || masters
                    .insert(id.clone(), (address.clone(), formula.clone(), shared_range))
                    .is_some()
            {
                return None;
            }
        }
        records.push(SharedFormulaCell {
            address,
            id,
            formula,
            range,
        });
    }

    let mut expanded = BTreeMap::new();
    for record in records {
        let Some((master_address, master_formula, shared_range)) = masters.get(&record.id) else {
            return None;
        };
        let target = parse_a1_range(&record.address).ok()?;
        let range_matches = record.range.as_deref().is_none_or(|range| {
            parse_a1_range(range).ok().is_some_and(|range| {
                range.first_row == shared_range.first_row
                    && range.first_col == shared_range.first_col
                    && range.last_row == shared_range.last_row
                    && range.last_col == shared_range.last_col
            })
        });
        if target.first_row != target.last_row
            || target.first_col != target.last_col
            || target.first_row < shared_range.first_row
            || target.first_row > shared_range.last_row
            || target.first_col < shared_range.first_col
            || target.first_col > shared_range.last_col
            || !range_matches
        {
            return None;
        }
        let formula = if record.address == *master_address {
            if record.formula != *master_formula {
                return None;
            }
            master_formula.clone()
        } else {
            if !record.formula.is_empty() {
                return None;
            }
            translate_formula(
                master_formula,
                shared_range.first_row,
                shared_range.first_col,
                target.first_row,
                target.first_col,
            )?
        };
        if expanded.insert(record.address, formula).is_some() {
            return None;
        }
    }
    Some(expanded)
}

fn translate_formula(
    formula: &str,
    base_row: u32,
    base_column: u16,
    target_row: u32,
    target_column: u16,
) -> Option<String> {
    let bytes = formula.as_bytes();
    let mut output = String::with_capacity(formula.len());
    let mut index = 0;
    let mut in_string = false;
    let mut in_quoted_sheet_name = false;
    let mut bracket_depth = 0_u32;

    while index < bytes.len() {
        let byte = bytes[index];
        if !byte.is_ascii() {
            let character = formula[index..].chars().next()?;
            output.push(character);
            index += character.len_utf8();
            continue;
        }
        if in_string {
            output.push(char::from(byte));
            if byte == b'"' {
                if bytes.get(index + 1) == Some(&b'"') {
                    output.push('"');
                    index += 2;
                    continue;
                }
                in_string = false;
            }
            index += 1;
            continue;
        }
        if in_quoted_sheet_name {
            output.push(char::from(byte));
            if byte == b'\'' {
                if bytes.get(index + 1) == Some(&b'\'') {
                    output.push('\'');
                    index += 2;
                    continue;
                }
                in_quoted_sheet_name = false;
            }
            index += 1;
            continue;
        }
        if byte == b'"' {
            in_string = true;
            output.push('"');
            index += 1;
            continue;
        }
        if byte == b'\'' {
            in_quoted_sheet_name = true;
            output.push('\'');
            index += 1;
            continue;
        }
        if byte == b'[' {
            bracket_depth += 1;
            output.push('[');
            index += 1;
            continue;
        }
        if byte == b']' && bracket_depth > 0 {
            bracket_depth -= 1;
            output.push(']');
            index += 1;
            continue;
        }
        if bracket_depth > 0 {
            output.push(char::from(byte));
            index += 1;
            continue;
        }

        let previous = index
            .checked_sub(1)
            .and_then(|position| bytes.get(position))
            .copied();
        if !previous.is_some_and(is_reference_identifier) {
            if let Some((end, first, last)) = parse_whole_column_range(bytes, index) {
                let Some(first_column) = translate_axis_index(
                    first.index,
                    first.absolute,
                    u32::from(base_column),
                    u32::from(target_column),
                    16_384,
                ) else {
                    output.push_str("#REF!");
                    index = end;
                    continue;
                };
                let Some(last_column) = translate_axis_index(
                    last.index,
                    last.absolute,
                    u32::from(base_column),
                    u32::from(target_column),
                    16_384,
                ) else {
                    output.push_str("#REF!");
                    index = end;
                    continue;
                };
                output.push_str(&format_column_reference(first_column, first.absolute));
                output.push(':');
                output.push_str(&format_column_reference(last_column, last.absolute));
                index = end;
                continue;
            }
            if let Some((end, first, last)) = parse_whole_row_range(bytes, index) {
                let Some(first_row) = translate_axis_index(
                    first.index,
                    first.absolute,
                    base_row,
                    target_row,
                    1_048_576,
                ) else {
                    output.push_str("#REF!");
                    index = end;
                    continue;
                };
                let Some(last_row) = translate_axis_index(
                    last.index,
                    last.absolute,
                    base_row,
                    target_row,
                    1_048_576,
                ) else {
                    output.push_str("#REF!");
                    index = end;
                    continue;
                };
                output.push_str(&format_row_reference(first_row, first.absolute));
                output.push(':');
                output.push_str(&format_row_reference(last_row, last.absolute));
                index = end;
                continue;
            }
        }
        if is_reference_start(byte) && !previous.is_some_and(is_reference_identifier) {
            if let Some((end, reference)) = parse_formula_reference(bytes, index) {
                let next = bytes.get(end).copied();
                if !next.is_some_and(is_reference_identifier)
                    && next != Some(b'!')
                    && next != Some(b'[')
                {
                    let translated_row = if reference.absolute_row {
                        Some(i64::from(reference.row))
                    } else {
                        i64::from(reference.row)
                            .checked_add(i64::from(target_row) - i64::from(base_row))
                    };
                    let translated_column = if reference.absolute_column {
                        Some(i64::from(reference.column))
                    } else {
                        i64::from(reference.column)
                            .checked_add(i64::from(target_column) - i64::from(base_column))
                    };
                    let Some(row) = translated_row.filter(|row| (0..1_048_576).contains(row))
                    else {
                        output.push_str("#REF!");
                        index = end;
                        continue;
                    };
                    let Some(column) =
                        translated_column.filter(|column| (0..16_384).contains(column))
                    else {
                        output.push_str("#REF!");
                        index = end;
                        continue;
                    };
                    output.push_str(&format_formula_reference(
                        row as u32,
                        column as u16,
                        reference.absolute_row,
                        reference.absolute_column,
                    ));
                    index = end;
                    continue;
                }
            }
        }
        let character = formula[index..].chars().next()?;
        output.push(character);
        index += character.len_utf8();
    }
    if in_string || in_quoted_sheet_name || bracket_depth != 0 {
        return None;
    }
    Some(output)
}

struct FormulaReference {
    row: u32,
    column: u16,
    absolute_row: bool,
    absolute_column: bool,
}

#[derive(Clone, Copy)]
struct AxisReference {
    index: u32,
    absolute: bool,
}

fn parse_whole_column_range(
    bytes: &[u8],
    start: usize,
) -> Option<(usize, AxisReference, AxisReference)> {
    let (first_end, first) = parse_column_reference(bytes, start)?;
    if bytes.get(first_end) != Some(&b':') {
        return None;
    }
    let (end, last) = parse_column_reference(bytes, first_end + 1)?;
    if bytes
        .get(end)
        .is_some_and(|byte| is_reference_identifier(*byte))
    {
        return None;
    }
    Some((end, first, last))
}

fn parse_column_reference(bytes: &[u8], start: usize) -> Option<(usize, AxisReference)> {
    let mut cursor = start;
    let absolute = bytes.get(cursor) == Some(&b'$');
    if absolute {
        cursor += 1;
    }
    let column_start = cursor;
    while bytes.get(cursor).is_some_and(u8::is_ascii_alphabetic) {
        cursor += 1;
    }
    if cursor == column_start {
        return None;
    }
    let mut column = 0_u32;
    for byte in &bytes[column_start..cursor] {
        column = column
            .checked_mul(26)?
            .checked_add(u32::from(byte.to_ascii_uppercase() - b'A' + 1))?;
    }
    if column == 0 || column > 16_384 {
        return None;
    }
    Some((
        cursor,
        AxisReference {
            index: column - 1,
            absolute,
        },
    ))
}

fn parse_whole_row_range(
    bytes: &[u8],
    start: usize,
) -> Option<(usize, AxisReference, AxisReference)> {
    let (first_end, first) = parse_row_reference(bytes, start)?;
    if bytes.get(first_end) != Some(&b':') {
        return None;
    }
    let (end, last) = parse_row_reference(bytes, first_end + 1)?;
    if bytes
        .get(end)
        .is_some_and(|byte| is_reference_identifier(*byte))
    {
        return None;
    }
    Some((end, first, last))
}

fn parse_row_reference(bytes: &[u8], start: usize) -> Option<(usize, AxisReference)> {
    let mut cursor = start;
    let absolute = bytes.get(cursor) == Some(&b'$');
    if absolute {
        cursor += 1;
    }
    let row_start = cursor;
    let mut row = 0_u32;
    while bytes.get(cursor).is_some_and(u8::is_ascii_digit) {
        row = row
            .checked_mul(10)?
            .checked_add(u32::from(bytes[cursor] - b'0'))?;
        cursor += 1;
    }
    if cursor == row_start || row == 0 || row > 1_048_576 {
        return None;
    }
    Some((
        cursor,
        AxisReference {
            index: row - 1,
            absolute,
        },
    ))
}

fn translate_axis_index(
    index: u32,
    absolute: bool,
    base: u32,
    target: u32,
    limit: u32,
) -> Option<u32> {
    let translated = if absolute {
        i64::from(index)
    } else {
        i64::from(index).checked_add(i64::from(target) - i64::from(base))?
    };
    (0..i64::from(limit))
        .contains(&translated)
        .then_some(translated as u32)
}

fn format_column_reference(column: u32, absolute: bool) -> String {
    let mut column_label = String::new();
    let mut current = column + 1;
    while current > 0 {
        let remainder = (current - 1) % 26;
        column_label.insert(0, char::from(b'A' + remainder as u8));
        current = (current - 1) / 26;
    }
    format!("{}{}", if absolute { "$" } else { "" }, column_label)
}

fn format_row_reference(row: u32, absolute: bool) -> String {
    format!("{}{}", if absolute { "$" } else { "" }, row + 1)
}

fn parse_formula_reference(bytes: &[u8], start: usize) -> Option<(usize, FormulaReference)> {
    let mut cursor = start;
    let absolute_column = bytes.get(cursor) == Some(&b'$');
    if absolute_column {
        cursor += 1;
    }
    let column_start = cursor;
    while bytes.get(cursor).is_some_and(u8::is_ascii_alphabetic) {
        cursor += 1;
    }
    if cursor == column_start {
        return None;
    }
    let mut column = 0_u32;
    for byte in &bytes[column_start..cursor] {
        column = column
            .checked_mul(26)?
            .checked_add(u32::from(byte.to_ascii_uppercase() - b'A' + 1))?;
    }
    if column == 0 || column > 16_384 {
        return None;
    }
    let absolute_row = bytes.get(cursor) == Some(&b'$');
    if absolute_row {
        cursor += 1;
    }
    let row_start = cursor;
    let mut row = 0_u32;
    while bytes.get(cursor).is_some_and(u8::is_ascii_digit) {
        row = row
            .checked_mul(10)?
            .checked_add(u32::from(bytes[cursor] - b'0'))?;
        cursor += 1;
    }
    if cursor == row_start || row == 0 || row > 1_048_576 {
        return None;
    }
    Some((
        cursor,
        FormulaReference {
            row: row - 1,
            column: (column - 1) as u16,
            absolute_row,
            absolute_column,
        },
    ))
}

fn is_reference_start(byte: u8) -> bool {
    byte.is_ascii_alphabetic() || byte == b'$'
}

fn is_reference_identifier(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'.' | b'$')
}

fn format_formula_reference(
    row: u32,
    column: u16,
    absolute_row: bool,
    absolute_column: bool,
) -> String {
    let mut column_label = String::new();
    let mut current = u32::from(column) + 1;
    while current > 0 {
        let remainder = (current - 1) % 26;
        column_label.insert(0, char::from(b'A' + remainder as u8));
        current = (current - 1) / 26;
    }
    format!(
        "{}{}{}{}",
        if absolute_column { "$" } else { "" },
        column_label,
        if absolute_row { "$" } else { "" },
        row + 1,
    )
}
