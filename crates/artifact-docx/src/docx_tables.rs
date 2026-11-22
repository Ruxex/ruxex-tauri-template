use super::*;

pub(super) fn table_geometry_set_command(args: &[String]) -> Result<Value, ArtifactError> {
    let mut input = None::<String>;
    let mut output = None::<String>;
    let mut widths = Vec::<usize>::new();
    let mut table_indices = Vec::<usize>::new();
    let mut has_table_indices = false;
    let mut indent = 120usize;
    let mut margins = BTreeMap::from([
        ("start".to_owned(), 120usize),
        ("end".to_owned(), 120usize),
        ("top".to_owned(), 80usize),
        ("bottom".to_owned(), 80usize),
    ]);
    let mut index = 0usize;
    while index < args.len() {
        match args[index].as_str() {
            "--json" => index += 1,
            "--input"
            | "--output"
            | "--indent-dxa"
            | "--table-index"
            | "--start-margin-dxa"
            | "--end-margin-dxa"
            | "--top-margin-dxa"
            | "--bottom-margin-dxa" => {
                let flag = args[index].as_str();
                let value = args.get(index + 1).ok_or_else(|| {
                    ArtifactError::new("invalid_arguments", format!("{flag} requires a value"))
                })?;
                match flag {
                    "--input" => input = Some(value.clone()),
                    "--output" => output = Some(value.clone()),
                    "--indent-dxa" => indent = parse_nonnegative_dxa(value, flag)?,
                    "--table-index" => {
                        has_table_indices = true;
                        table_indices.push(value.parse::<usize>().map_err(|_| {
                            ArtifactError::new(
                                "invalid_arguments",
                                "table index must be a nonnegative integer",
                            )
                        })?);
                    }
                    _ => {
                        let side = match flag {
                            "--start-margin-dxa" => "start",
                            "--end-margin-dxa" => "end",
                            "--top-margin-dxa" => "top",
                            _ => "bottom",
                        };
                        margins.insert(side.to_owned(), parse_nonnegative_dxa(value, flag)?);
                    }
                }
                index += 2;
            }
            "--column-widths-dxa" => {
                index += 1;
                while let Some(value) = args.get(index).filter(|value| !value.starts_with("--")) {
                    let width = value.parse::<usize>().map_err(|_| {
                        ArtifactError::new(
                            "invalid_arguments",
                            "column widths must be positive DXA integers",
                        )
                    })?;
                    if width == 0 {
                        return Err(ArtifactError::new(
                            "invalid_arguments",
                            "column widths must be positive DXA integers",
                        ));
                    }
                    widths.push(width);
                    index += 1;
                }
            }
            other => {
                return Err(ArtifactError::new(
                    "invalid_arguments",
                    format!("unknown flag: {other}"),
                ));
            }
        }
    }
    let input =
        input.ok_or_else(|| ArtifactError::new("invalid_arguments", "--input is required"))?;
    let output =
        output.ok_or_else(|| ArtifactError::new("invalid_arguments", "--output is required"))?;
    if widths.is_empty() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "--column-widths-dxa requires at least one positive width",
        ));
    }
    if has_table_indices && table_indices.is_empty() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "select at least one table, or omit --table-index to select all",
        ));
    }
    if table_indices
        .iter()
        .collect::<std::collections::HashSet<_>>()
        .len()
        != table_indices.len()
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "--table-index values must not be repeated",
        ));
    }
    let mut selected_indices = Vec::<usize>::new();
    let total_width = widths.iter().sum::<usize>();
    let output_path = rewrite_docx_package(&input, &output, |name, bytes| {
        if name != "word/document.xml" {
            return Ok(());
        }
        let xml = String::from_utf8(bytes.clone())
            .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
        let body = xml_element_spans(&xml, "w:body")?
            .into_iter()
            .next()
            .ok_or_else(|| {
                ArtifactError::new("invalid_ooxml_xml", "word/document.xml is missing w:body")
            })?;
        let body_xml = &xml[body.start..body.end];
        let tables = direct_child_spans(body_xml)?
            .into_iter()
            .filter(|child| child.name == "w:tbl")
            .collect::<Vec<_>>();
        if tables.is_empty() {
            return Err(ArtifactError::new(
                "invalid_arguments",
                "document has no top-level body tables",
            ));
        }
        if has_table_indices {
            if table_indices
                .iter()
                .any(|table_index| *table_index >= tables.len())
            {
                return Err(ArtifactError::new(
                    "invalid_arguments",
                    format!("table index must be between 0 and {}", tables.len() - 1),
                ));
            }
            selected_indices = table_indices.clone();
        } else {
            selected_indices = (0..tables.len()).collect();
        }
        // Preflight every selected table before editing any of them.
        for table_index in &selected_indices {
            validate_geometry_table(
                &body_xml[tables[*table_index].start..tables[*table_index].end],
                *table_index,
                widths.len(),
            )?;
        }
        let mut updated_body = body_xml.to_owned();
        for table_index in selected_indices.iter().rev() {
            let table = &tables[*table_index];
            let changed = apply_table_geometry(
                &updated_body[table.start..table.end],
                &widths,
                indent,
                &margins,
            )?;
            updated_body.replace_range(table.start..table.end, &changed);
        }
        let mut updated_xml = xml;
        updated_xml.replace_range(body.start..body.end, &updated_body);
        *bytes = updated_xml.into_bytes();
        Ok(())
    })?;
    Ok(json!({
        "ok": true,
        "input": Path::new(&input).canonicalize().unwrap_or_else(|_| PathBuf::from(&input)),
        "output": output_path,
        "tableIndices": selected_indices,
        "columnWidthsDxa": widths,
        "tableWidthDxa": total_width,
        "indentDxa": indent,
        "cellMarginsDxa": margins,
        "limitations": [
            "only top-level body tables are selected; header/footer tables are untouched",
            "merged cells, gridSpan, hMerge/vMerge, and irregular row cell counts are refused"
        ]
    }))
}

pub(super) fn parse_nonnegative_dxa(value: &str, flag: &str) -> Result<usize, ArtifactError> {
    value.parse::<usize>().map_err(|_| {
        ArtifactError::new(
            "invalid_arguments",
            format!("{flag} must be a nonnegative DXA integer"),
        )
    })
}

pub(super) fn validate_geometry_table(
    table: &str,
    index: usize,
    column_count: usize,
) -> Result<(), ArtifactError> {
    let rows = direct_child_spans(table)?
        .into_iter()
        .filter(|child| child.name == "w:tr")
        .collect::<Vec<_>>();
    if rows.is_empty() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            format!("table {index} has no direct body rows"),
        ));
    }
    for (row_index, row) in rows.iter().enumerate() {
        let row_xml = &table[row.start..row.end];
        let cells = direct_child_spans(row_xml)?
            .into_iter()
            .filter(|child| child.name == "w:tc")
            .collect::<Vec<_>>();
        for cell in &cells {
            let cell_xml = &row_xml[cell.start..cell.end];
            let tc_properties = direct_child_spans(cell_xml)?
                .into_iter()
                .find(|child| child.name == "w:tcPr");
            if let Some(properties) = tc_properties {
                let properties_xml = &cell_xml[properties.start..properties.end];
                if direct_child_spans(properties_xml)?.iter().any(|child| {
                    matches!(child.name.as_str(), "w:gridSpan" | "w:hMerge" | "w:vMerge")
                }) {
                    return Err(ArtifactError::new(
                        "invalid_arguments",
                        format!(
                            "table {index} contains merged cells (gridSpan, hMerge, or vMerge) and cannot be resized safely"
                        ),
                    ));
                }
            }
        }
        if cells.len() != column_count {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!(
                    "table {index}, row {row_index} has {} cells; expected {column_count} columns",
                    cells.len()
                ),
            ));
        }
    }
    Ok(())
}

pub(super) fn apply_table_geometry(
    table: &str,
    widths: &[usize],
    indent: usize,
    margins: &BTreeMap<String, usize>,
) -> Result<String, ArtifactError> {
    let mut updated = table.to_owned();
    let table_properties = direct_child_spans(&updated)?
        .into_iter()
        .find(|child| child.name == "w:tblPr");
    if table_properties.is_none() {
        updated = insert_after_opening_tag(&updated, "w:tblPr", "<w:tblPr/>")?;
    }
    let properties_span = direct_child_spans(&updated)?
        .into_iter()
        .find(|child| child.name == "w:tblPr")
        .ok_or_else(|| ArtifactError::new("invalid_ooxml_xml", "could not create w:tblPr"))?;
    let mut properties = updated[properties_span.start..properties_span.end].to_owned();
    const TBLPR_ORDER: &[&str] = &[
        "w:tblStyle",
        "w:tblpPr",
        "w:tblOverlap",
        "w:bidiVisual",
        "w:tblStyleRowBandSize",
        "w:tblStyleColBandSize",
        "w:tblW",
        "w:jc",
        "w:tblCellSpacing",
        "w:tblInd",
        "w:tblBorders",
        "w:shd",
        "w:tblLayout",
        "w:tblCellMar",
        "w:tblLook",
        "w:tblCaption",
        "w:tblDescription",
    ];
    for (tag, fragment) in [
        (
            "w:tblW",
            format!(
                "<w:tblW w:w=\"{}\" w:type=\"dxa\"/>",
                widths.iter().sum::<usize>()
            ),
        ),
        (
            "w:tblInd",
            format!("<w:tblInd w:w=\"{indent}\" w:type=\"dxa\"/>"),
        ),
        ("w:tblLayout", "<w:tblLayout w:type=\"fixed\"/>".to_owned()),
    ] {
        properties = upsert_ordered_xml_child(&properties, "w:tblPr", tag, &fragment, TBLPR_ORDER)?;
    }
    let updated_properties_span = direct_child_spans(&updated)?
        .into_iter()
        .find(|child| child.name == "w:tblPr")
        .unwrap();
    updated.replace_range(
        updated_properties_span.start..updated_properties_span.end,
        &properties,
    );

    let grid_span = direct_child_spans(&updated)?
        .into_iter()
        .find(|child| child.name == "w:tblGrid");
    let grid = format!(
        "<w:tblGrid>{}</w:tblGrid>",
        widths
            .iter()
            .map(|width| format!("<w:gridCol w:w=\"{width}\"/>"))
            .collect::<String>()
    );
    if let Some(grid_span) = grid_span {
        updated.replace_range(grid_span.start..grid_span.end, &grid);
    } else {
        let properties_span = direct_child_spans(&updated)?
            .into_iter()
            .find(|child| child.name == "w:tblPr")
            .unwrap();
        updated.insert_str(properties_span.end, &grid);
    }

    let rows = direct_child_spans(&updated)?
        .into_iter()
        .filter(|child| child.name == "w:tr")
        .collect::<Vec<_>>();
    for row in rows.iter().rev() {
        let row_xml = updated[row.start..row.end].to_owned();
        let cells = direct_child_spans(&row_xml)?
            .into_iter()
            .filter(|child| child.name == "w:tc")
            .collect::<Vec<_>>();
        for (cell_index, cell) in cells.iter().enumerate().rev() {
            let original_cell = row_xml[cell.start..cell.end].to_owned();
            let changed_cell = apply_cell_geometry(&original_cell, widths[cell_index], margins)?;
            let offset = row.start + cell.start;
            updated.replace_range(offset..offset + original_cell.len(), &changed_cell);
        }
    }
    Ok(updated)
}

pub(super) fn apply_cell_geometry(
    cell: &str,
    width: usize,
    margins: &BTreeMap<String, usize>,
) -> Result<String, ArtifactError> {
    let mut updated = cell.to_owned();
    let properties_span = direct_child_spans(&updated)?
        .into_iter()
        .find(|child| child.name == "w:tcPr");
    if properties_span.is_none() {
        updated = insert_after_opening_tag(&updated, "w:tcPr", "<w:tcPr/>")?;
    }
    let properties_span = direct_child_spans(&updated)?
        .into_iter()
        .find(|child| child.name == "w:tcPr")
        .unwrap();
    let mut properties = updated[properties_span.start..properties_span.end].to_owned();
    const TCPR_ORDER: &[&str] = &[
        "w:cnfStyle",
        "w:tcW",
        "w:gridSpan",
        "w:hMerge",
        "w:vMerge",
        "w:tcBorders",
        "w:shd",
        "w:noWrap",
        "w:tcMar",
        "w:textDirection",
        "w:tcFitText",
        "w:vAlign",
        "w:hideMark",
        "w:headers",
        "w:cellIns",
        "w:cellDel",
        "w:cellMerge",
    ];
    properties = upsert_ordered_xml_child(
        &properties,
        "w:tcPr",
        "w:tcW",
        &format!("<w:tcW w:w=\"{width}\" w:type=\"dxa\"/>"),
        TCPR_ORDER,
    )?;
    let margins_span = direct_child_spans(&properties)?
        .into_iter()
        .find(|child| child.name == "w:tcMar");
    if margins_span.is_none() {
        properties =
            upsert_ordered_xml_child(&properties, "w:tcPr", "w:tcMar", "<w:tcMar/>", TCPR_ORDER)?;
    }
    let margins_span = direct_child_spans(&properties)?
        .into_iter()
        .find(|child| child.name == "w:tcMar")
        .unwrap();
    let mut cell_margins = properties[margins_span.start..margins_span.end].to_owned();
    const TCMAR_ORDER: &[&str] = &[
        "w:top",
        "w:start",
        "w:bottom",
        "w:end",
        "w:insideH",
        "w:insideV",
    ];
    for side in ["top", "start", "bottom", "end"] {
        let value = margins.get(side).copied().unwrap_or(0);
        let tag = format!("w:{side}");
        let fragment = format!("<{tag} w:w=\"{value}\" w:type=\"dxa\"/>");
        cell_margins =
            upsert_ordered_xml_child(&cell_margins, "w:tcMar", &tag, &fragment, TCMAR_ORDER)?;
    }
    let margins_span = direct_child_spans(&properties)?
        .into_iter()
        .find(|child| child.name == "w:tcMar")
        .unwrap();
    properties.replace_range(margins_span.start..margins_span.end, &cell_margins);
    let properties_span = direct_child_spans(&updated)?
        .into_iter()
        .find(|child| child.name == "w:tcPr")
        .unwrap();
    updated.replace_range(properties_span.start..properties_span.end, &properties);
    Ok(updated)
}

pub(super) fn insert_after_opening_tag(
    xml: &str,
    child_tag: &str,
    child: &str,
) -> Result<String, ArtifactError> {
    let open_end = find_xml_tag_end(xml, 0).ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_xml", "element opening tag is malformed")
    })?;
    if xml[..=open_end].trim_end().ends_with("/>") {
        let parent = xml[..open_end]
            .trim_end()
            .strip_suffix("/")
            .unwrap_or(&xml[..open_end]);
        let parent_tag = parent
            .rsplit('<')
            .next()
            .and_then(|name| name.split_whitespace().next())
            .unwrap_or_default();
        let parent_tag = parent_tag.trim_end_matches('>');
        return Ok(format!(
            "{parent}>{child}</{parent_tag}>{}",
            &xml[open_end + 1..]
        ));
    }
    let _ = child_tag;
    let mut updated = xml.to_owned();
    updated.insert_str(open_end + 1, child);
    Ok(updated)
}

pub(super) fn upsert_ordered_xml_child(
    parent: &str,
    parent_tag: &str,
    child_tag: &str,
    child_fragment: &str,
    order: &[&str],
) -> Result<String, ArtifactError> {
    let opening_end = find_xml_tag_end(parent, 0).ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_xml", "parent opening tag is malformed")
    })?;
    if parent[..=opening_end].trim_end().ends_with("/>") {
        let opening = parent[..opening_end]
            .trim_end()
            .strip_suffix('/')
            .unwrap_or(&parent[..opening_end]);
        let expanded = format!("{opening}></{parent_tag}>{}", &parent[opening_end + 1..]);
        return upsert_ordered_xml_child(&expanded, parent_tag, child_tag, child_fragment, order);
    }
    let children = direct_child_spans(parent)?;
    if let Some(existing) = children.iter().find(|child| child.name == child_tag) {
        let mut updated = parent.to_owned();
        updated.replace_range(existing.start..existing.end, child_fragment);
        return Ok(updated);
    }
    let target_rank = order
        .iter()
        .position(|tag| *tag == child_tag)
        .unwrap_or(order.len());
    if let Some(next) = children.iter().find(|child| {
        order
            .iter()
            .position(|tag| *tag == child.name)
            .is_some_and(|rank| rank > target_rank)
    }) {
        let mut updated = parent.to_owned();
        updated.insert_str(next.start, child_fragment);
        return Ok(updated);
    }
    let closing = format!("</{parent_tag}>");
    let close_at = parent.rfind(&closing).ok_or_else(|| {
        ArtifactError::new(
            "invalid_ooxml_xml",
            format!("{parent_tag} closing tag is missing"),
        )
    })?;
    let mut updated = parent.to_owned();
    updated.insert_str(close_at, child_fragment);
    Ok(updated)
}

pub(super) fn tables_to_csv_command(args: &[String]) -> Result<Value, ArtifactError> {
    let flags = cli::parse_flags(args)?;
    for (flag, _) in &flags {
        if !matches!(flag.as_str(), "input" | "output-dir" | "--json") {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    tables_to_csv(
        cli::required_flag(&flags, "input")?,
        cli::required_flag(&flags, "output-dir")?,
    )
}

pub(super) fn tables_to_csv(input_path: &str, output_dir: &str) -> Result<Value, ArtifactError> {
    let source = Path::new(input_path)
        .canonicalize()
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    if !source.is_file()
        || !source
            .extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("docx"))
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "input must be a regular .docx file",
        ));
    }
    validate_docx_package(source.to_string_lossy().as_ref())?;
    let file = File::open(&source)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let mut archive = ZipArchive::new(file)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let document_xml = read_docx_part(&mut archive, "word/document.xml")?;
    let tables = ooxml::blocks(&document_xml, "w:tbl");
    let mut csv_files = Vec::with_capacity(tables.len());
    for table in tables {
        let mut csv = String::from("\u{feff}");
        for row in ooxml::blocks(&table, "w:tr") {
            let cells = ooxml::blocks(&row, "w:tc")
                .iter()
                .map(|cell| ooxml::text_values(cell, "w:t").join(""))
                .map(|cell| csv_cell(&cell))
                .collect::<Vec<_>>();
            csv.push_str(&cells.join(","));
            csv.push_str("\r\n");
        }
        csv_files.push(csv);
    }

    let destination = Path::new(output_dir);
    fs::create_dir_all(destination)
        .map_err(|error| ArtifactError::new("output_error", error.to_string()))?;
    let destination = destination
        .canonicalize()
        .map_err(|error| ArtifactError::new("output_error", error.to_string()))?;
    let outputs = (1..=csv_files.len())
        .map(|index| destination.join(format!("table-{index}.csv")))
        .collect::<Vec<_>>();
    if let Some(collision) = outputs.iter().find(|path| path.exists()) {
        return Err(ArtifactError::new(
            "output_exists",
            format!("output already exists: {}", collision.display()),
        ));
    }

    let mut created = Vec::new();
    for (path, contents) in outputs.iter().zip(csv_files.iter()) {
        let write_result = (|| {
            let mut file = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(path)
                .map_err(|error| ArtifactError::new("output_error", error.to_string()))?;
            created.push(path.clone());
            file.write_all(contents.as_bytes())
                .map_err(|error| ArtifactError::new("output_error", error.to_string()))?;
            file.sync_all()
                .map_err(|error| ArtifactError::new("output_error", error.to_string()))
        })();
        if let Err(error) = write_result {
            for created_path in &created {
                let _ = fs::remove_file(created_path);
            }
            return Err(error);
        }
    }
    Ok(json!({
        "ok": true,
        "outputs": outputs.iter().map(|path| path.to_string_lossy()).collect::<Vec<_>>(),
        "count": outputs.len(),
    }))
}

pub(super) fn csv_cell(value: &str) -> String {
    if value
        .chars()
        .any(|character| matches!(character, ',' | '"' | '\r' | '\n'))
    {
        format!("\"{}\"", value.replace('"', "\"\""))
    } else {
        value.to_string()
    }
}
