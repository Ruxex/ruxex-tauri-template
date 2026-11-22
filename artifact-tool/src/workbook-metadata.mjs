import { randomUUID } from "node:crypto";

import { ArtifactToolError, parseRange } from "./a1-range.mjs";
import { rangeAddress } from "./workbook-address.mjs";

function commentGuid() { return `{${randomUUID().toUpperCase()}}`; }

class WorkbookCommentThread {
  constructor(collection, sheet, model) { this.collection = collection; this.sheet = sheet; this.model = model; }
  get id() { return this.model.id; }
  get cell() { return { sheetName: this.sheet.name, address: this.model.cell }; }
  get text() { return this.model.text; }
  get authorId() { return this.model.personId; }
  get resolved() { return this.model.resolved; }
  get replies() { return this.model.replies.map((reply) => structuredClone(reply)); }
  addReply(text) {
    if (typeof text !== "string" || !text.trim()) throw new ArtifactToolError("invalid_comment", "comment reply text must be non-empty");
    const person = this.collection.self;
    if (!person) throw new ArtifactToolError("comment_author_required", "set a comment author before adding a reply");
    const reply = { id: commentGuid(), parentId: this.model.id, personId: person.id, text, timestamp: new Date().toISOString() };
    this.model.replies.push(reply);
    return structuredClone(reply);
  }
  resolve() { this.model.resolved = true; }
  reopen() { this.model.resolved = false; }
}

export class WorkbookComments {
  constructor(workbook, self = undefined, people = []) {
    this.workbook = workbook;
    this._self = self;
    this._people = new Map(people.map((person) => [person.id, structuredClone(person)]));
    if (self) this._people.set(self.id, structuredClone(self));
  }
  get self() { return this._self ? structuredClone(this._self) : undefined; }
  get people() { return [...this._people.values()].map((person) => structuredClone(person)); }
  setSelf(person) {
    if (!person || typeof person.displayName !== "string" || !person.displayName.trim()) throw new ArtifactToolError("invalid_comment_author", "displayName is required for threaded comments");
    const displayName = person.displayName.trim();
    const selected = (this._self?.displayName === displayName ? this._people.get(this._self.id) : undefined)
      ?? [...this._people.values()].find((candidate) => candidate.displayName === displayName
        && (person.userId === undefined || candidate.userId === person.userId)
        && (person.providerId === undefined || candidate.providerId === person.providerId));
    this._self = selected
      ? { ...selected, displayName, ...(person.userId !== undefined ? { userId: person.userId } : {}), ...(person.providerId !== undefined ? { providerId: person.providerId } : {}) }
      : { id: commentGuid(), displayName, userId: person.userId ?? "", providerId: person.providerId ?? "None" };
    this._people.set(this._self.id, this._self);
    return this._self.id;
  }
  addThread(target, text) {
    const cell = target?.cell;
    const sheet = cell?.worksheet;
    if (!sheet || sheet.workbook !== this.workbook || typeof text !== "string" || !text.trim()) throw new ArtifactToolError("invalid_comment", "thread requires a workbook cell and non-empty text");
    if (cell.bounds.rows !== 1 || cell.bounds.columns !== 1) throw new ArtifactToolError("invalid_comment", "thread target must be a single cell");
    const address = rangeAddress(cell.bounds.start.row, cell.bounds.start.column, cell.bounds.end.row, cell.bounds.end.column);
    const range = parseRange(address);
    if (!this._self) throw new ArtifactToolError("comment_author_required", "set a comment author before adding a thread");
    const model = { id: commentGuid(), personId: this._self.id, cell: range.reference, text, timestamp: new Date().toISOString(), resolved: false, replies: [] };
    sheet._commentData.push(model);
    return new WorkbookCommentThread(this, sheet, model);
  }
  getThread(id) {
    for (const sheet of this.workbook.worksheets.items) {
      const model = sheet._commentData.find((thread) => thread.id === id);
      if (model) return new WorkbookCommentThread(this, sheet, model);
    }
    return null;
  }
  get items() { return this.workbook.worksheets.items.flatMap((sheet) => sheet._commentData.map((thread) => ({ ...structuredClone(thread), sheetName: sheet.name }))); }
}

export class WorkbookCalculation {
  constructor(options = {}) {
    this._iteration = { enabled: false, maxIterations: 100, maxChange: 0.001 };
    if (options.iteration) this.iteration = options.iteration;
  }

  get iteration() { return structuredClone(this._iteration); }

  set iteration(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)
      || Object.keys(value).some((key) => !["enabled", "maxIterations", "maxChange"].includes(key))) {
      throw new ArtifactToolError("invalid_calculation_settings", "iteration must contain only enabled, maxIterations, and maxChange");
    }
    const iteration = { ...this._iteration, ...value };
    if (typeof iteration.enabled !== "boolean"
      || !Number.isInteger(iteration.maxIterations) || iteration.maxIterations < 1 || iteration.maxIterations > 32767
      || typeof iteration.maxChange !== "number" || !Number.isFinite(iteration.maxChange) || iteration.maxChange <= 0) {
      throw new ArtifactToolError("invalid_calculation_settings", "iteration requires a boolean enabled, maxIterations from 1 to 32767, and a finite positive maxChange");
    }
    this._iteration = iteration;
  }

  toJSON() { return { iteration: this.iteration }; }
}


export class DataValidationCollection {
  constructor(worksheet) {
    this.worksheet = worksheet;
  }

  add(options) {
    if (!options || typeof options !== "object" || typeof options.range !== "string" || !options.rule) {
      throw new ArtifactToolError("invalid_data_validation", "data validation requires a target range and rule");
    }
    const range = parseRange(options.range).reference;
    const rule = structuredClone(options.rule);
    const validationOptions = ["inputTitle", "inputMessage", "errorTitle", "errorMessage", "errorStyle", "showInputMessage", "showErrorAlert", "ignoreBlank", "showDropdown"];
    if (Object.keys(options).some((key) => !["range", "rule", ...validationOptions].includes(key))) {
      throw new ArtifactToolError("invalid_data_validation", "unsupported data validation option");
    }
    for (const key of ["inputTitle", "errorTitle"]) {
      if (options[key] !== undefined && (typeof options[key] !== "string" || [...options[key]].length > 32)) {
        throw new ArtifactToolError("invalid_data_validation", `${key} must be a string of at most 32 characters`);
      }
    }
    for (const key of ["inputMessage", "errorMessage"]) {
      if (options[key] !== undefined && (typeof options[key] !== "string" || [...options[key]].length > 255)) {
        throw new ArtifactToolError("invalid_data_validation", `${key} must be a string of at most 255 characters`);
      }
    }
    if (options.errorStyle !== undefined && !["stop", "warning", "information"].includes(options.errorStyle)) {
      throw new ArtifactToolError("invalid_data_validation", "errorStyle must be stop, warning, or information");
    }
    for (const key of ["showInputMessage", "showErrorAlert", "ignoreBlank", "showDropdown"]) {
      if (options[key] !== undefined && typeof options[key] !== "boolean") {
        throw new ArtifactToolError("invalid_data_validation", `${key} must be a boolean`);
      }
    }
    if (!new Set(["list", "whole", "decimal", "date", "time", "textLength", "custom"]).has(rule.type)) {
      throw new ArtifactToolError("invalid_data_validation", `unsupported validation type: ${rule.type}`);
    }
    if (rule.type === "list" && !((Array.isArray(rule.values) && rule.values.length > 0) || (typeof rule.formula1 === "string" && rule.formula1.trim()))) {
      throw new ArtifactToolError("invalid_data_validation", "list validation requires values or a source formula");
    }
    if (rule.type === "custom") {
      if (typeof rule.formula1 !== "string" || !rule.formula1.trim().startsWith("=") || rule.formula1.length > 8192) {
        throw new ArtifactToolError("invalid_data_validation", "custom validation requires a formula beginning with =");
      }
    } else if (rule.type !== "list") {
      if (!new Set(["between", "notBetween", "equal", "notEqual", "greaterThan", "greaterThanOrEqual", "lessThan", "lessThanOrEqual"]).has(rule.operator)) {
        throw new ArtifactToolError("invalid_data_validation", `unsupported validation operator: ${rule.operator}`);
      }
      const needsSecond = rule.operator === "between" || rule.operator === "notBetween";
      const formulaValid = (value) => (rule.type === "date" || rule.type === "time")
        ? ((typeof value === "string" && value.trim().length > 0 && value.length <= 8192) || Number.isFinite(Number(value)))
        : Number.isFinite(Number(value));
      if (!formulaValid(rule.formula1) || (needsSecond && !formulaValid(rule.formula2))) {
        throw new ArtifactToolError("invalid_data_validation", "validation requires valid formula values");
      }
      if (["whole", "textLength"].includes(rule.type) && (!Number.isInteger(Number(rule.formula1)) || (needsSecond && !Number.isInteger(Number(rule.formula2))))) {
        throw new ArtifactToolError("invalid_data_validation", "whole-number and text-length validation require integer formula values");
      }
      if (rule.type === "whole" && [rule.formula1, ...(needsSecond ? [rule.formula2] : [])].some((value) => Number(value) < -2_147_483_648 || Number(value) > 2_147_483_647)) {
        throw new ArtifactToolError("invalid_data_validation", "whole-number validation values must fit a signed 32-bit integer");
      }
      if (rule.type === "textLength" && [rule.formula1, ...(needsSecond ? [rule.formula2] : [])].some((value) => Number(value) < 0 || Number(value) > 32767)) {
        throw new ArtifactToolError("invalid_data_validation", "textLength values must be from 0 through 32767");
      }
    }
    const validation = { range, rule };
    for (const key of validationOptions) if (options[key] !== undefined) validation[key] = options[key];
    this.worksheet._dataValidationData.push(validation);
    return validation;
  }

  get items() {
    return this.worksheet._dataValidationData.map((item) => structuredClone(item));
  }
}
