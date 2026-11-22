import { FormulaEvaluationError } from "./formula-evaluation-error.mjs";
import { numberValue, truthy } from "./formula-values.mjs";

export const RANDOM_FUNCTION_NAMES = new Set(["RAND", "RANDBETWEEN", "RANDARRAY"]);

function randomInteger(minimum, maximum) {
  return minimum + Math.floor(Math.random() * (maximum - minimum + 1));
}

export function evaluateRandomFunction(name, args) {
  switch (name) {
    case "RAND":
      if (args.length !== 0) throw new FormulaEvaluationError("invalid_formula", "RAND takes no arguments");
      return Math.random();
    case "RANDBETWEEN": {
      if (args.length !== 2) throw new FormulaEvaluationError("invalid_formula", "RANDBETWEEN requires bottom and top");
      const bottom = Math.trunc(numberValue(args[0]));
      const top = Math.trunc(numberValue(args[1]));
      if (bottom > top) throw new FormulaEvaluationError("unsupported_formula", "RANDBETWEEN bottom must not exceed top");
      return randomInteger(bottom, top);
    }
    case "RANDARRAY": {
      if (args.length > 5) throw new FormulaEvaluationError("invalid_formula", "RANDARRAY accepts at most five arguments");
      const rows = args[0] == null ? 1 : numberValue(args[0]);
      const columns = args[1] == null ? 1 : numberValue(args[1]);
      const minimum = args[2] == null ? 0 : numberValue(args[2]);
      const maximum = args[3] == null ? 1 : numberValue(args[3]);
      const wholeNumber = args[4] == null ? false : truthy(args[4]);
      if (!Number.isInteger(rows) || rows < 1 || rows > 1_048_576
        || !Number.isInteger(columns) || columns < 1 || columns > 16_384 || rows * columns > 100_000) {
        throw new FormulaEvaluationError("unsupported_formula", "RANDARRAY dimensions must fit the worksheet and stay within 100000 cells");
      }
      if (!(minimum < maximum)) {
        throw new FormulaEvaluationError("unsupported_formula", "RANDARRAY minimum must be less than maximum");
      }
      if (wholeNumber) {
        const lowerInteger = Math.trunc(minimum);
        const upperInteger = Math.trunc(maximum);
        if (lowerInteger > upperInteger) {
          throw new FormulaEvaluationError("unsupported_formula", "RANDARRAY whole-number bounds must contain an integer");
        }
        return Array.from({ length: rows }, () => Array.from({ length: columns }, () => randomInteger(lowerInteger, upperInteger)));
      }
      const width = maximum - minimum;
      return Array.from({ length: rows }, () => Array.from({ length: columns }, () => minimum + Math.random() * width));
    }
  }
  throw new FormulaEvaluationError("unsupported_formula", `unsupported random function: ${name}`);
}
