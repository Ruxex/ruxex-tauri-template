import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { JSONPath } from "jsonpath-plus";
import { ArtifactToolError } from "../a1-range.mjs";

function inspectionElement(object, slideIndex, elementIndex) {
  const kind = object.kind === "text" ? "textbox" : object.kind;
  const element = {
    id: object.id,
    kind,
  };
  if (object.options?.name !== undefined) element.name = object.options.name;
  if (object.kind === "shape") element.geometry = object.shape;
  if (object.kind === "text") element.geometry = "textbox";
  if (object.kind === "shape") {
    if (object.options?.fill !== undefined) element.fill = object.options.fill;
    if (object.options?.line !== undefined) element.line = structuredClone(object.options.line);
    if (object.options?.shadow !== undefined) element.shadow = structuredClone(object.options.shadow);
    if (object.options?.borderRadius !== undefined) element.borderRadius = object.options.borderRadius;
  }
  if (object.text !== undefined) element.text = object.text;
  if (object.src !== undefined) {
    element.src = object.src;
    element.altText = object.altText;
    element.alt = object.altText;
    if (object.prompt !== undefined) element.prompt = object.prompt;
    if (object.hyperlink !== undefined) element.hyperlink = { ...object.hyperlink };
    if (object.options?.geometry !== undefined) element.geometry = object.options.geometry;
    if (object.options?.borderRadius !== undefined) element.borderRadius = object.options.borderRadius;
    if (object.options?.crop !== undefined) element.crop = structuredClone(object.options.crop);
    if (object.options?.fit !== undefined) element.fit = object.options.fit;
  }
  if (object.options?.title !== undefined) element.title = object.options.title;
  if (object.textRuns !== undefined) element.textRuns = structuredClone(object.textRuns);
  if (object.rows !== undefined) {
    element.rows = object.rows.map((row) => [...row]);
    element.cells = object.rows.map((row, rowIndex) => row.map((value, columnIndex) => {
      const cell = object.cellOptions?.[rowIndex]?.[columnIndex] ?? {};
      return {
        value,
        ...(cell.fill !== undefined ? { fill: cell.fill } : {}),
        ...(cell.colspan !== undefined ? { colspan: cell.colspan } : {}),
        ...(cell.rowspan !== undefined ? { rowspan: cell.rowspan } : {}),
        ...(cell.textStyle ? { style: { ...cell.textStyle } } : {}),
        ...(cell.borders ? { borders: structuredClone(cell.borders) } : {}),
        ...(cell.margins !== undefined ? { margins: structuredClone(cell.margins) } : {}),
        ...(cell.anchor !== undefined ? { anchor: cell.anchor } : {}),
        ...(cell.horizontalOverflow !== undefined ? { horizontalOverflow: cell.horizontalOverflow } : {}),
      };
    }));
  }
  if (object.series !== undefined) {
    element.chartType = object.type;
    element.chartOptions = Object.fromEntries(Object.entries(object.options ?? {})
      .filter(([key]) => !["x", "y", "w", "h"].includes(key)));
    element.series = object.series.map((series) => ({
      name: series.name,
      labels: [...series.labels],
      values: [...series.values],
    }));
  }
  const options = object.options ?? {};
  if (["x", "y", "w", "h"].some((key) => Number.isFinite(options[key]))) {
    element.position = {
      ...(Number.isFinite(options.x) ? { left: options.x } : {}),
      ...(Number.isFinite(options.y) ? { top: options.y } : {}),
      ...(Number.isFinite(options.w) ? { width: options.w } : {}),
      ...(Number.isFinite(options.h) ? { height: options.h } : {}),
    };
  }
  const style = options.textStyle ?? Object.fromEntries(
    ["fontSize", "fontFace", "bold", "italic", "color", "align", "valign"]
      .filter((key) => options[key] !== undefined)
      .map((key) => [key, options[key]]),
  );
  if (Object.keys(style).length > 0) element.style = { ...style };
  return element;
}

function inspectionTree(presentation) {
  return {
    schema: "openai.presentation.inspection/v1",
    unit: "px",
    kind: "presentation",
    id: presentation.id,
    title: presentation.title,
    comments: presentation._commentThreads.map((thread) => ({
      id: thread.id,
      kind: "thread",
      body: thread.body,
      author: structuredClone(thread.author),
      createdAt: thread.createdAt,
      updatedAt: thread.updatedAt,
      target: structuredClone(thread.target),
      ...(thread.position ? { position: structuredClone(thread.position) } : {}),
      resolved: thread.resolved,
      replies: structuredClone(thread.replies),
    })),
    slides: presentation.slides.items.map((slide, index) => {
      const titleObject = slide.objects.find(
        (object) => object.kind === "text" && object.options.role === "title",
      );
      return {
        id: slide.id,
        kind: "slide",
        index,
        layout: { id: slide.layoutId, name: slide.layout },
        ...(titleObject ? { title: titleObject.text } : {}),
        background: { fill: slide.background.fill },
        elements: slide.objects.filter((object) => !object.fillSourceOnly).map((object, elementIndex) =>
          inspectionElement(object, index, elementIndex),
        ),
        notes: { id: slide.notesId, kind: "notes", text: slide.notes },
      };
    }),
  };
}

export function slideLayoutRecord(presentation, slide, detail = "compact") {
  if (detail !== "compact" && detail !== "full" && detail !== undefined) throw new ArtifactToolError("invalid_layout_detail", "layout detail must be compact or full");
  const index = presentation.slides.items.indexOf(slide);
  const record = {
    schema: "openai.presentation.layout/v5",
    unit: "px",
    slide: {
      id: slide.id,
      kind: "slide",
      index,
      position: { left: 0, top: 0, width: slide.size.width, height: slide.size.height },
      layout: { id: slide.layoutId, name: slide.layout },
      background: { fill: slide.background.fill },
    },
    elements: slide.objects.filter((object) => !object.fillSourceOnly).map((object, elementIndex) => {
      const element = inspectionElement(object, index, elementIndex);
      if (detail === "full" && object.textParagraphs) element.paragraphs = structuredClone(object.textParagraphs);
      return { ...element, scope: "slide", editable: true };
    }),
  };
  if (detail === "full") {
    const layout = presentation.layouts.getItem(slide.layout, false);
    if (layout) {
      record.inheritedLayers = [{
        id: layout.id,
        kind: "layout",
        name: layout.name,
        scope: "layout",
        editable: false,
        elements: [
          ...layout._objects.map((object, objectIndex) => ({
            ...inspectionElement({ ...object, id: `${layout.id}/master-${objectIndex}` }, index, objectIndex),
            scope: "layout",
            editable: false,
            order: objectIndex,
          })),
          ...layout.placeholders.items.map((placeholder, placeholderIndex) => ({
          id: `${layout.id}/ph-${placeholder.type}-${placeholder.index}`,
          kind: placeholder.geometry === "textbox" ? "textbox" : "shape",
          geometry: placeholder.geometry,
          placeholderType: placeholder.type,
          placeholderIndex: placeholder.index,
          name: placeholder.name ?? `${placeholder.type}-${placeholder.index}`,
          position: {
            left: placeholder.position.x ?? 0,
            top: placeholder.position.y ?? 0,
            width: placeholder.position.w ?? 0,
            height: placeholder.position.h ?? 0,
          },
          ...(placeholder.text ? { text: placeholder.text } : {}),
          scope: "layout",
          editable: false,
          order: layout._masterObjects.length + layout._objects.length + placeholderIndex,
        })),
        ],
      }];
      record.inheritedLayers.unshift({
        id: `${layout.id}/master`,
        kind: "master",
        name: `${layout.name} master`,
        scope: "master",
        editable: false,
        elements: layout._masterObjects.map((object, objectIndex) => ({
          ...inspectionElement({ ...object, id: `${layout.id}/master-${objectIndex}` }, index, objectIndex),
          scope: "master",
          editable: false,
          order: objectIndex,
        })),
      });
    }
  }
  return record;
}

function splitExpression(expression, operator) {
  let depth = 0;
  let quote = "";
  for (let index = 0; index <= expression.length - operator.length; index += 1) {
    const character = expression[index];
    if (quote) {
      if (character === quote && expression[index - 1] !== "\\") quote = "";
      continue;
    }
    if (character === "'" || character === '"') quote = character;
    else if (character === "(" || character === "[") depth += 1;
    else if (character === ")" || character === "]") depth -= 1;
    else if (depth === 0 && expression.slice(index, index + operator.length) === operator) {
      return [expression.slice(0, index).trim(), expression.slice(index + operator.length).trim()];
    }
  }
  return undefined;
}

function jsonPathValue(node, expression) {
  const path = expression.trim().replace(/^@/, "$");
  if (path === "@" || path === "$" || path === "$." || path === "@.") return node;
  try {
    const result = JSONPath({ path, json: node, resultType: "value", wrap: false, eval: "safe" });
    return result;
  } catch {
    return path.replace(/^\$\.?/, "").split(".").filter(Boolean).reduce((value, key) => {
      if (Array.isArray(value) && /^\d+$/.test(key)) return value[Number(key)];
      return value?.[key];
    }, node);
  }
}

function jsonPathLiteral(value, node) {
  const expression = value.trim();
  if ((expression.startsWith("'") && expression.endsWith("'")) ||
      (expression.startsWith('"') && expression.endsWith('"'))) return expression.slice(1, -1);
  if (expression === "true") return true;
  if (expression === "false") return false;
  if (expression === "null") return null;
  if (/^-?\d+(?:\.\d+)?$/.test(expression)) return Number(expression);
  const fn = /^(search|match|length|count|value)\((.*)\)$/.exec(expression);
  if (fn) {
    const splitArgs = splitExpression(fn[2], ",");
    const args = splitArgs ? [splitArgs[0], splitArgs[1]] : [fn[2].trim()];
    const selected = jsonPathValue(node, args[0]);
    if (fn[1] === "length") return typeof selected === "string" ? [...selected].length : Array.isArray(selected) ? selected.length : 0;
    if (fn[1] === "count") return Array.isArray(selected) ? selected.length : selected === undefined ? 0 : 1;
    if (fn[1] === "value") return Array.isArray(selected) && selected.length === 1 ? selected[0] : selected;
    if (typeof selected !== "string") return false;
    try {
      const regex = new RegExp(String(args[1] ?? "").replace(/^(['"])(.*)\1$/, "$2"), "u");
      return fn[1] === "search" ? regex.test(selected) : new RegExp(`^(?:${regex.source})$`, "u").test(selected);
    } catch {
      throw new ArtifactToolError("invalid_inspect_query", "invalid I-Regexp pattern in JSONPath filter");
    }
  }
  if (expression.startsWith("@.")) return jsonPathValue(node, expression);
  return undefined;
}

function evaluateJsonPathFilter(node, expression) {
  let value = expression.trim();
  while (value.startsWith("(") && value.endsWith(")")) value = value.slice(1, -1).trim();
  const or = splitExpression(value, "||");
  if (or) return evaluateJsonPathFilter(node, or[0]) || evaluateJsonPathFilter(node, or[1]);
  const and = splitExpression(value, "&&");
  if (and) return evaluateJsonPathFilter(node, and[0]) && evaluateJsonPathFilter(node, and[1]);
  if (value.startsWith("!")) return !evaluateJsonPathFilter(node, value.slice(1));
  const comparison = /^(.*?)\s*(==|!=|<=|>=|<|>)\s*(.*?)$/.exec(value);
  if (comparison) {
    const left = jsonPathLiteral(comparison[1], node);
    const right = jsonPathLiteral(comparison[3], node);
    switch (comparison[2]) {
      case "==": return left === right;
      case "!=": return left !== right;
      case "<": return left < right;
      case ">": return left > right;
      case "<=": return left <= right;
      case ">=": return left >= right;
      default: return false;
    }
  }
  const operand = jsonPathLiteral(value, node);
  return Boolean(operand);
}

function matchingBracket(select, start) {
  let depth = 0;
  let quote = "";
  for (let index = start; index < select.length; index += 1) {
    const character = select[index];
    if (quote) {
      if (character === quote && select[index - 1] !== "\\") quote = "";
    } else if (character === "'" || character === '"') quote = character;
    else if (character === "[") depth += 1;
    else if (character === "]" && --depth === 0) return index;
  }
  return -1;
}

function descendants(node) {
  const found = [];
  const visit = (value) => {
    if (Array.isArray(value)) {
      for (const item of value) { found.push(item); visit(item); }
    } else if (value && typeof value === "object") {
      for (const item of Object.values(value)) { found.push(item); visit(item); }
    }
  };
  visit(node);
  return found;
}

function selectInspectionRecordsLocal(tree, select) {
  if (typeof select !== "string" || !select.startsWith("$")) {
    throw new ArtifactToolError("invalid_inspect_query", "select must be a JSONPath expression rooted at $");
  }
  let cursor = 1;
  let nodes = [tree];
  while (cursor < select.length) {
    if (select.startsWith("..", cursor)) {
      cursor += 2;
      const start = cursor;
      while (cursor < select.length && /[\w$*]/.test(select[cursor])) cursor += 1;
      const key = select.slice(start, cursor);
      nodes = nodes.flatMap((node) => descendants(node).flatMap((child) =>
        key === "*" ? (Array.isArray(child) ? child : child && typeof child === "object" ? Object.values(child) : []) :
          child && typeof child === "object" && child[key] !== undefined ? [child[key]] : []));
      continue;
    }
    if (select[cursor] === ".") {
      cursor += 1;
      const start = cursor;
      while (cursor < select.length && /[\w$-]/.test(select[cursor])) cursor += 1;
      const key = select.slice(start, cursor);
      if (!key) throw new ArtifactToolError("invalid_inspect_query", `invalid JSONPath at character ${cursor}`);
      nodes = nodes.flatMap((node) => key === "*"
        ? Array.isArray(node) ? [...node] : node && typeof node === "object" ? Object.values(node) : []
        : node?.[key] === undefined ? [] : [node[key]]);
      continue;
    }
    if (select[cursor] === "[") {
      const end = matchingBracket(select, cursor);
      if (end < 0) throw new ArtifactToolError("invalid_inspect_query", `unterminated JSONPath selector at character ${cursor}`);
      const selector = select.slice(cursor + 1, end).trim();
      if (selector === "*") nodes = nodes.flatMap((node) => Array.isArray(node) ? [...node] : node && typeof node === "object" ? Object.values(node) : []);
      else if (selector.startsWith("?(") && selector.endsWith(")")) {
        const predicate = selector.slice(2, -1);
        nodes = nodes.flatMap((node) => {
          const candidates = Array.isArray(node) ? node : node && typeof node === "object" ? Object.values(node) : [];
          return candidates.filter((candidate) => evaluateJsonPathFilter(candidate, predicate));
        });
      } else if (/^-?\d+$/.test(selector)) {
        const index = Number(selector);
        nodes = nodes.flatMap((node) => {
          if (!Array.isArray(node)) return [];
          const value = node[index < 0 ? node.length + index : index];
          return value === undefined ? [] : [value];
        });
      } else if (/^-?\d*(?::-?\d*){1,2}$/.test(selector)) {
        const [rawStart = "", rawEnd = "", rawStep = "1"] = selector.split(":");
        const step = Number(rawStep || 1);
        if (step === 0) throw new ArtifactToolError("invalid_inspect_query", "JSONPath slice step cannot be zero");
        nodes = nodes.flatMap((node) => {
          if (!Array.isArray(node)) return [];
          let start = rawStart ? Number(rawStart) : step > 0 ? 0 : node.length - 1;
          let end = rawEnd ? Number(rawEnd) : step > 0 ? node.length : -1;
          if (start < 0) start += node.length;
          if (end < 0 && rawEnd) end += node.length;
          const slice = [];
          for (let index = start; step > 0 ? index < end : index > end; index += step) if (node[index] !== undefined) slice.push(node[index]);
          return slice;
        });
      } else if (/^(?:'[^']*'|"[^"]*")(?:\s*,\s*(?:'[^']*'|"[^"]*"))+$/.test(selector)) {
        const keys = [...selector.matchAll(/'([^']*)'|"([^"]*)"/g)].map((match) => match[1] ?? match[2]);
        nodes = nodes.flatMap((node) => keys.flatMap((key) => node?.[key] === undefined ? [] : [node[key]]));
      } else if ((selector.startsWith("'") && selector.endsWith("'")) || (selector.startsWith('"') && selector.endsWith('"'))) {
        const key = selector.slice(1, -1);
        nodes = nodes.flatMap((node) => node?.[key] === undefined ? [] : [node[key]]);
      } else if (selector.includes(",")) {
        if (!/^-?\d+(?:\s*,\s*-?\d+)*$/.test(selector)) {
          throw new ArtifactToolError("invalid_inspect_query", `invalid array index union at character ${cursor}`);
        }
        const indexes = selector.split(",").map((item) => Number(item.trim()));
        nodes = nodes.flatMap((node) => Array.isArray(node) ? indexes.map((index) => node[index < 0 ? node.length + index : index]).filter((item) => item !== undefined) : []);
      } else {
        throw new ArtifactToolError("invalid_inspect_query", `unsupported JSONPath selector at character ${cursor}`);
      }
      cursor = end + 1;
      continue;
    }
    throw new ArtifactToolError("invalid_inspect_query", `invalid JSONPath at character ${cursor}`);
  }
  return nodes;
}

function selectInspectionRecords(tree, select) {
  if (typeof select !== "string" || !select.startsWith("$")) {
    throw new ArtifactToolError("invalid_inspect_query", "select must be a JSONPath expression rooted at $");
  }
  let quote = "";
  const delimiters = [];
  for (let index = 0; index < select.length; index += 1) {
    const character = select[index];
    if (quote) {
      if (character === quote && select[index - 1] !== "\\") quote = "";
      continue;
    }
    if (character === "'" || character === '"') quote = character;
    else if (character === "[" || character === "(") delimiters.push(character);
    else if (character === "]" || character === ")") {
      const expected = character === "]" ? "[" : "(";
      if (delimiters.pop() !== expected) throw new ArtifactToolError("invalid_inspect_query", `unmatched ${character} in JSONPath`);
    }
  }
  if (quote || delimiters.length) throw new ArtifactToolError("invalid_inspect_query", "unterminated quote or selector in JSONPath");
  try {
    if (/\b(?:search|match|length|count|value)\s*\(/.test(select) || /\[["'][^\]]*,\s*["']/.test(select)) {
      return selectInspectionRecordsLocal(tree, select);
    }
    return JSONPath({ path: select, json: tree, resultType: "value", wrap: true, eval: "safe" });
  } catch (error) {
    throw new ArtifactToolError(
      "invalid_inspect_query",
      `JSONPath query is invalid or unsupported: ${error.message}`,
    );
  }
}

function projectInspectionRecord(record, include) {
  if (!include) return record;
  const result = {};
  for (const fieldPath of include) {
    if (typeof fieldPath !== "string" || fieldPath.length === 0) {
      throw new ArtifactToolError("invalid_inspect_field", "inspection fields must be non-empty strings");
    }
    const parts = fieldPath.split(".");
    const first = parts[0];
    if (record[first] === undefined) continue;
    if (parts.length === 1) {
      result[first] = record[first];
      continue;
    }
    if (Array.isArray(record[first])) {
      const nested = parts.slice(1).join(".");
      const projected = record[first]
        .map((item) => projectInspectionRecord(item, [nested]));
      if (Array.isArray(result[first])) {
        result[first] = result[first].map((item, index) => ({
          ...item,
          ...(projected[index] ?? {}),
        }));
      } else {
        result[first] = projected;
      }
      continue;
    }
    const value = parts.slice(1).reduce((current, key) => current?.[key], record[first]);
    if (value !== undefined) result[first] = { ...(result[first] ?? {}), [parts.at(-1)]: value };
  }
  return result;
}

export async function queryInspection(presentation, options) {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new ArtifactToolError("invalid_inspect_query", "inspection options must be an object");
  }
  const { select, include, fileName, kind, search, maxChars, target } = options;
  if (select !== undefined && (typeof select !== "string" || select.length === 0)) {
    throw new ArtifactToolError("invalid_inspect_query", "inspection select must be a non-empty string");
  }
  if (select === undefined && [kind, search, maxChars].every((value) => value === undefined)) {
    throw new ArtifactToolError("invalid_inspect_query", "inspection requires select or a kind, search, or maxChars option");
  }
  if (kind !== undefined && (typeof kind !== "string" || kind.trim() === "")) {
    throw new ArtifactToolError("invalid_inspect_kind", "inspection kind must be a comma-separated string");
  }
  if (search !== undefined && (typeof search !== "string" || search.length === 0)) {
    throw new ArtifactToolError("invalid_inspect_search", "inspection search must be a non-empty string");
  }
  if (maxChars !== undefined && (!Number.isSafeInteger(maxChars) || maxChars < 1)) {
    throw new ArtifactToolError("invalid_inspect_limit", "inspection maxChars must be a positive integer");
  }
  if (include !== undefined && (!Array.isArray(include) || include.some((field) => typeof field !== "string"))) {
    throw new ArtifactToolError("invalid_inspect_field", "inspection include must be an array of field paths");
  }
  const beforeLines = target?.beforeLines ?? 0;
  const afterLines = target?.afterLines ?? 0;
  if (target !== undefined && (!target || typeof target !== "object" || Array.isArray(target)
    || !Number.isSafeInteger(beforeLines) || beforeLines < 0
    || !Number.isSafeInteger(afterLines) || afterLines < 0)) {
    throw new ArtifactToolError("invalid_inspect_target", "inspection target context line counts must be non-negative integers");
  }
  const tree = inspectionTree(presentation);
  const kinds = kind === undefined ? undefined : new Set(kind.split(",").map((value) => value.trim()).filter(Boolean)
    .map((value) => value === "text" ? "textbox" : value));
  const candidates = select === undefined
    ? [
      ...(!kinds || kinds.has("thread") ? tree.comments : []),
      ...tree.slides.flatMap((slide) => [
      ...(!kinds || kinds.has("slide") ? [slide] : []),
      ...(!kinds || kinds.has("layout") ? [{ id: slide.layout.id, kind: "layout", name: slide.layout.name, slideId: slide.id }] : []),
      ...(!kinds || kinds.has("notes") ? [slide.notes] : []),
      ...slide.elements,
      ]),
    ]
    : selectInspectionRecords(tree, select);
  const records = candidates
    .filter((record) => target === undefined || (record?.kind === "thread" && (!target?.id || record.id === target.id || record.target?.slideId === target.id || record.target?.elementId === target.id)))
    .filter((record) => !kinds || kinds.has(record?.kind))
    .filter((record) => search === undefined || JSON.stringify(record).toLowerCase().includes(search.toLowerCase()))
    .map((record) => {
      if (record?.kind !== "thread" || (beforeLines === 0 && afterLines === 0) || !record.target?.elementId) return record;
      const slide = presentation.slides.items.find((item) => item.id === record.target.slideId);
      const element = slide?.objects.find((item) => item.id === record.target.elementId);
      if (typeof element?.text !== "string") return record;
      const lines = element.text.split("\n");
      const startOffset = Math.max(0, record.target.start ?? 0);
      const endOffset = Math.max(startOffset, record.target.end ?? startOffset);
      let cursor = 0;
      let firstLine = 0;
      let lastLine = 0;
      for (let index = 0; index < lines.length; index += 1) {
        const lineEnd = cursor + lines[index].length;
        if (cursor <= startOffset && startOffset <= lineEnd && firstLine === 0) firstLine = index;
        if (cursor <= endOffset && endOffset <= lineEnd) { lastLine = index; break; }
        cursor = lineEnd + 1;
      }
      const contextStart = Math.max(0, firstLine - beforeLines);
      const contextEnd = Math.min(lines.length, lastLine + afterLines + 1);
      return { ...record, context: { before: lines.slice(contextStart, firstLine), match: lines.slice(firstLine, lastLine + 1), after: lines.slice(lastLine + 1, contextEnd) } };
    })
    .map((record) => record && typeof record === "object"
      ? projectInspectionRecord(record, include)
      : record);
  let ndjson = records.map((record) => JSON.stringify(record)).join("\n");
  const truncated = maxChars !== undefined && ndjson.length > maxChars;
  if (truncated) ndjson = `${ndjson.slice(0, Math.max(0, maxChars - 1))}…`;
  const result = { records, recordCount: records.length, ndjson, ...(truncated ? { truncated: true } : {}) };
  if (presentation.sourcePath) {
    result.sourcePath = presentation.sourcePath;
    result.diagnostics = [...presentation.lossDiagnostics];
    result.editable = presentation.lossDiagnostics.length === 0;
  }
  if (fileName !== undefined) {
    if (typeof fileName !== "string" || fileName.trim() === "") {
      throw new ArtifactToolError("invalid_inspect_path", "inspection fileName must be a non-empty path");
    }
    const path = resolve(fileName);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, ndjson.length > 0 ? `${ndjson}\n` : "", "utf8");
    result.path = path;
    result.status = "saved";
  }
  return result;
}
