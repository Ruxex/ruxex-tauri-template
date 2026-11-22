import { FormulaEvaluationError } from "./formula-evaluation-error.mjs";
import { numberValue, textValue } from "./formula-values.mjs";

const MAX_BIT_VALUE = 2 ** 48 - 1;
const BASES = new Map([
  ["BIN", { radix: 2, bits: 10, width: 10, pattern: /^[01]{1,10}$/ }],
  ["OCT", { radix: 8, bits: 30, width: 10, pattern: /^[0-7]{1,10}$/ }],
  ["HEX", { radix: 16, bits: 40, width: 10, pattern: /^[0-9a-f]{1,10}$/i }],
]);
const BASE_CONVERSION_NAMES = new Set(
  [...BASES.keys()].flatMap((source) => [...BASES.keys()]
    .filter((target) => target !== source)
    .map((target) => source + "2" + target))
    .concat([...BASES.keys()].flatMap((base) => [base + "2DEC", "DEC2" + base])),
);

export const ENGINEERING_FUNCTION_NAMES = new Set([
  ...BASE_CONVERSION_NAMES,
  "BITAND", "BITLSHIFT", "BITOR", "BITRSHIFT", "BITXOR", "DELTA", "GESTEP",
]);

function fail(message) {
  throw new FormulaEvaluationError("unsupported_formula", message);
}

function decodeBase(value, baseName) {
  const text = textValue(value);
  const { radix, bits, width, pattern } = BASES.get(baseName);
  if (!pattern.test(text)) fail(baseName + " input must contain one to " + width + " valid base-" + radix + " digits");
  const unsigned = BigInt(parseInt(text, radix));
  if (text.length === width) {
    const signBit = 1n << BigInt(bits - 1);
    const modulus = 1n << BigInt(bits);
    if (unsigned >= signBit) return Number(unsigned - modulus);
  }
  return Number(unsigned);
}

function decodeDecimal(value) {
  const number = numberValue(value);
  if (!Number.isInteger(number)) fail("decimal base conversion requires an integer");
  return Math.trunc(number);
}

function encodeBase(value, baseName, places) {
  const { bits, width, radix } = BASES.get(baseName);
  const number = decodeDecimal(value);
  const minimum = -(2 ** (bits - 1));
  const maximum = 2 ** (bits - 1) - 1;
  if (number < minimum || number > maximum) fail(baseName + " conversion is outside the signed " + bits + "-bit range");
  if (number < 0) return (2 ** bits + number).toString(radix).toUpperCase().padStart(width, "0");
  const digits = number.toString(radix).toUpperCase();
  if (places === undefined || places === null) return digits;
  const count = Math.trunc(numberValue(places));
  if (count < 1 || count > width || digits.length > count) {
    fail(baseName + " places must fit the converted digits and stay from 1 through " + width);
  }
  return digits.padStart(count, "0");
}

function evaluateBaseConversion(name, args) {
  if (args.length < 1 || args.length > 2) {
    throw new FormulaEvaluationError("invalid_formula", name + " requires a number and optional places");
  }
  const [source, target] = name.split("2");
  if (source === "DEC") return encodeBase(args[0], target, args[1]);
  if (target === "DEC") return decodeBase(args[0], source);
  return encodeBase(decodeBase(args[0], source), target, args[1]);
}

function bitOperands(name, args) {
  if (args.length !== 2) {
    throw new FormulaEvaluationError("invalid_formula", name + " requires two arguments");
  }
  const numbers = args.map(numberValue);
  if (numbers.some((number) => !Number.isInteger(number) || number < 0 || number > MAX_BIT_VALUE)) {
    fail(name + " arguments must be integers from 0 through 2^48-1");
  }
  return numbers.map((number) => BigInt(number));
}

export function evaluateEngineeringFunction(name, args) {
  if (BASE_CONVERSION_NAMES.has(name)) return evaluateBaseConversion(name, args);
  switch (name) {
    case "BITAND":
    case "BITOR":
    case "BITXOR": {
      const [left, right] = bitOperands(name, args);
      if (name === "BITAND") return Number(left & right);
      if (name === "BITOR") return Number(left | right);
      return Number(left ^ right);
    }
    case "BITLSHIFT":
    case "BITRSHIFT": {
      if (args.length !== 2) throw new FormulaEvaluationError("invalid_formula", name + " requires two arguments");
      const [number] = bitOperands(name, [args[0], 0]);
      const shift = numberValue(args[1]);
      if (!Number.isInteger(shift)) fail(name + " shift amount must be an integer");
      if (Math.abs(shift) > 53) fail(name + " shift amount must be between -53 and 53");
      const shiftLeft = name === "BITLSHIFT" ? shift >= 0 : shift < 0;
      const amount = BigInt(Math.abs(shift));
      const result = shiftLeft ? number << amount : number >> amount;
      if (result > BigInt(MAX_BIT_VALUE)) fail(name + " result exceeds 2^48-1");
      return Number(result);
    }
    case "DELTA":
      if (args.length < 1 || args.length > 2) throw new FormulaEvaluationError("invalid_formula", "DELTA requires one or two arguments");
      return Number(numberValue(args[0]) === numberValue(args[1] ?? 0));
    case "GESTEP":
      if (args.length < 1 || args.length > 2) throw new FormulaEvaluationError("invalid_formula", "GESTEP requires one or two arguments");
      return Number(numberValue(args[0]) >= numberValue(args[1] ?? 0));
    default:
      fail("unsupported engineering function: " + name);
  }
}
