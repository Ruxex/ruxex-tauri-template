export class FormulaEvaluationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "FormulaEvaluationError";
    this.code = code;
  }
}
