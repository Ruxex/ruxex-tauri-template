import { FormulaEvaluationError } from "./formula-evaluation-error.mjs";

function tokenize(source) {
  const tokens = [];
  let index = 0;
  while (index < source.length) {
    const character = source[index];
    if (/\s/.test(character)) {
      index += 1;
      continue;
    }
    if (/[0-9.]/.test(character)) {
      const match = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?/.exec(source.slice(index));
      if (!match) throw new FormulaEvaluationError("invalid_formula", "invalid number in formula");
      const value = Number(match[0]);
      if (!Number.isFinite(value)) throw new FormulaEvaluationError("invalid_formula", "numeric literal must be finite");
      tokens.push({ type: "number", value });
      index += match[0].length;
      continue;
    }
    if (character === '"') {
      let value = "";
      let cursor = index + 1;
      let terminated = false;
      while (cursor < source.length) {
        if (source[cursor] !== '"') {
          value += source[cursor];
          cursor += 1;
        } else if (source[cursor + 1] === '"') {
          value += '"';
          cursor += 2;
        } else {
          terminated = true;
          cursor += 1;
          break;
        }
      }
      if (!terminated) throw new FormulaEvaluationError("invalid_formula", "unterminated string in formula");
      tokens.push({ type: "string", value });
      index = cursor;
      continue;
    }
    const tableName = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(source.slice(index));
    const structuredStart = tableName && source[index + tableName[0].length] === "["
      ? index + tableName[0].length
      : character === "[" ? index : -1;
    if (structuredStart >= 0) {
      let depth = 0;
      let end = structuredStart;
      for (; end < source.length; end += 1) {
        if (source[end] === "'" && "'[]#@".includes(source[end + 1] ?? "")) {
          end += 1;
        } else if (source[end] === "[") depth += 1;
        else if (source[end] === "]") {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      if (depth !== 0) throw new FormulaEvaluationError("invalid_formula", "unterminated structured table reference");
      tokens.push({ type: "structured_reference", value: source.slice(index, end + 1) });
      index = end + 1;
      continue;
    }
    if (character === "'") {
      let cursor = index + 1;
      let sheetName = "";
      while (cursor < source.length) {
        if (source[cursor] === "'" && source[cursor + 1] === "'") {
          sheetName += "'";
          cursor += 2;
        } else if (source[cursor] === "'") break;
        else sheetName += source[cursor++];
      }
      if (source[cursor] !== "'" || source[cursor + 1] !== "!") throw new FormulaEvaluationError("invalid_formula", "quoted sheet reference must end with '!'");
      const cell = /^\$?(?:[A-Za-z]{1,3}(?:\$?[1-9][0-9]*)?|[1-9][0-9]*)/.exec(source.slice(cursor + 2));
      if (!cell) throw new FormulaEvaluationError("invalid_formula", "quoted sheet reference requires a cell address");
      tokens.push({ type: "identifier", value: `'${sheetName}'!${cell[0]}` });
      index = cursor + 2 + cell[0].length;
      continue;
    }
    if (character === "$" || /[A-Za-z_]/.test(character)) {
      const cell = /^\$?[A-Za-z]{1,3}\$?[1-9][0-9]*/.exec(source.slice(index));
      const followedByIdentifier = cell && /[A-Za-z_]/.test(source[index + cell[0].length] ?? "");
      if (cell && !followedByIdentifier) {
        tokens.push({ type: "identifier", value: cell[0] });
        index += cell[0].length;
        continue;
      }
      const absoluteAxis = /^\$(?:[A-Za-z]{1,3}|[1-9][0-9]*)/.exec(source.slice(index));
      if (absoluteAxis) {
        tokens.push({ type: "identifier", value: absoluteAxis[0] });
        index += absoluteAxis[0].length;
        continue;
      }
      const fullColumn = /^[A-Za-z]{1,3}(?=:)/.exec(source.slice(index));
      if (fullColumn) {
        tokens.push({ type: "identifier", value: fullColumn[0] });
        index += fullColumn[0].length;
        continue;
      }
    }
    if (/[A-Za-z_]/.test(character)) {
      const match = /^[A-Za-z_][A-Za-z0-9_]*(?:\.(?:[A-Za-z_][A-Za-z0-9_]*|[0-9]+[A-Za-z_][A-Za-z0-9_]*))*/.exec(source.slice(index));
      tokens.push({ type: "identifier", value: match[0] });
      index += match[0].length;
      continue;
    }
    const twoCharacter = source.slice(index, index + 2);
    if ([">=", "<=", "<>"].includes(twoCharacter)) {
      tokens.push({ type: "operator", value: twoCharacter });
      index += 2;
      continue;
    }
    if (character === "{") {
      tokens.push({ type: "array_start", value: character });
      index += 1;
      continue;
    }
    if (character === "}") {
      tokens.push({ type: "array_end", value: character });
      index += 1;
      continue;
    }
    if (character === ";") {
      tokens.push({ type: "array_row", value: character });
      index += 1;
      continue;
    }
    if ("+-*/(),:<>=!&%^#\\".includes(character)) {
      tokens.push({
        type: character === "(" || character === ")" || character === "," || character === ":" ? character : "operator",
        value: character,
      });
      index += 1;
      continue;
    }
    throw new FormulaEvaluationError("invalid_formula", "unsupported token in formula: " + character);
  }
  tokens.push({ type: "eof", value: "" });
  return tokens;
}

export { tokenize };
