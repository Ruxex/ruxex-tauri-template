import { readFile, writeFile, mkdir, access, unlink, stat } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";

import {
  PDFArray,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFName,
  PDFOptionList,
  PDFRadioGroup,
  PDFSignature,
  PDFTextField,
} from "pdf-lib";

import { ArtifactToolError } from "./a1-range.mjs";

const MAX_PDF_BYTES = 16 * 1024 * 1024;
const MAX_PDF_PAGES = 500;
const NAME = (value) => PDFName.of(value);

function formError(code, message) {
  return new ArtifactToolError(code, message);
}

function normalizeField(field) {
  let type = "unsupported";
  let value = null;
  if (field instanceof PDFTextField) {
    type = "text";
    value = field.getText() ?? "";
  } else if (field instanceof PDFCheckBox) {
    type = "checkbox";
    value = field.isChecked();
  } else if (field instanceof PDFRadioGroup) {
    type = "radio";
    value = field.getSelected() ?? null;
  } else if (field instanceof PDFDropdown) {
    type = "dropdown";
    value = field.getSelected();
  } else if (field instanceof PDFOptionList) {
    type = "list";
    value = field.getSelected();
  } else if (field instanceof PDFSignature) {
    type = "signature";
    value = null;
  }
  const widgets = field.acroField.getWidgets();
  const signatureValue = field.acroField.getInheritableAttribute(NAME("V"));
  return {
    name: field.getName(),
    type,
    value,
    widgetCount: widgets.length,
    appearanceCount: widgets.filter((widget) => widget.AP()?.get(NAME("N"))).length,
    signed: type === "signature" && Boolean(signatureValue) && signatureValue.constructor.name !== "PDFNull",
  };
}

function inspectDocument(document) {
  const acroForm = document.catalog.getAcroForm();
  const fields = acroForm ? document.getForm().getFields().map(normalizeField) : [];
  const widgetDicts = new Set();
  if (acroForm) {
    for (const field of document.getForm().getFields()) {
      for (const widget of field.acroField.getWidgets()) widgetDicts.add(widget.dict);
    }
  }

  let widgetCount = 0;
  let orphanWidgetCount = 0;
  for (const page of document.getPages()) {
    const annotations = page.node.Annots();
    if (!(annotations instanceof PDFArray)) continue;
    for (let index = 0; index < annotations.size(); index += 1) {
      const annotation = annotations.lookupMaybe(index, PDFDict);
      if (!annotation) continue;
      if (annotation.lookup(NAME("Subtype"), PDFName).asString() !== "/Widget") continue;
      widgetCount += 1;
      if (!widgetDicts.has(annotation)) orphanWidgetCount += 1;
    }
  }
  const names = fields.map((field) => field.name);
  const duplicateNames = [...new Set(names.filter((name, index) => names.indexOf(name) !== index))];
  const signed = fields.some((field) => field.signed);
  const signatureFieldCount = fields.filter((field) => field.type === "signature").length;
  const hasXfa = Boolean(acroForm?.dict.get(NAME("XFA")));
  const diagnostics = [];
  if (duplicateNames.length) diagnostics.push(`duplicate field names: ${duplicateNames.join(", ")}`);
  if (orphanWidgetCount) diagnostics.push(`${orphanWidgetCount} widget annotation(s) are not attached to an AcroForm field`);
  if (hasXfa) diagnostics.push("XFA forms are not supported");
  if (fields.some((field) => field.type === "unsupported")) diagnostics.push("one or more AcroForm field types are unsupported");
  return {
    ok: true,
    fields,
    widgetCount,
    hasAcroForm: Boolean(acroForm),
    signed,
    signatureFieldCount,
    ambiguous: duplicateNames.length > 0 || orphanWidgetCount > 0,
    diagnostics,
  };
}

async function loadDocument(sourcePath) {
  const metadata = await stat(sourcePath);
  if (metadata.size > MAX_PDF_BYTES) throw formError("pdf_size_limit", "PDF exceeds the 16 MiB limit");
  const bytes = await readFile(sourcePath);
  if (bytes.length > MAX_PDF_BYTES) throw formError("pdf_size_limit", "PDF exceeds the 16 MiB limit");
  try {
    const document = await PDFDocument.load(bytes, { updateMetadata: false });
    if (document.getPageCount() > MAX_PDF_PAGES) {
      throw formError("pdf_page_limit", `PDF is limited to ${MAX_PDF_PAGES} pages`);
    }
    return document;
  } catch (error) {
    if (error instanceof ArtifactToolError) throw error;
    throw formError("invalid_pdf", `could not open PDF form data: ${error.message}`);
  }
}

function assertSafeInspection(inspection) {
  if (inspection.diagnostics.some((message) => message.includes("XFA") || message.includes("unsupported"))) {
    throw formError("unsupported_form", inspection.diagnostics.join("; "));
  }
  if (inspection.ambiguous) throw formError("ambiguous_form", `ambiguous form structure: ${inspection.diagnostics.join("; ")}`);
}

function applyFieldValue(form, name, field, value) {
  switch (field.type) {
    case "text":
      if (typeof value !== "string") throw formError("invalid_form_value", `field ${name} requires a string`);
      form.getTextField(name).setText(value);
      return;
    case "checkbox":
      if (typeof value !== "boolean") throw formError("invalid_form_value", `field ${name} requires a boolean`);
      if (value) form.getCheckBox(name).check();
      else form.getCheckBox(name).uncheck();
      return;
    case "radio":
      if (typeof value !== "string") throw formError("invalid_form_value", `field ${name} requires a string option`);
      form.getRadioGroup(name).select(value);
      return;
    case "dropdown":
      if (!(typeof value === "string" || (Array.isArray(value) && value.every((item) => typeof item === "string")))) {
        throw formError("invalid_form_value", `field ${name} requires a string or string array`);
      }
      form.getDropdown(name).select(value);
      return;
    case "list":
      if (!(typeof value === "string" || (Array.isArray(value) && value.every((item) => typeof item === "string")))) {
        throw formError("invalid_form_value", `field ${name} requires a string or string array`);
      }
      form.getOptionList(name).select(value);
      return;
    case "signature":
      throw formError("unsupported_form_field", `signature field ${name} cannot be filled`);
    default:
      throw formError("unsupported_form_field", `field ${name} has unsupported type ${field.type}`);
  }
}

async function writeNewFile(outputPath, bytes) {
  if (typeof outputPath !== "string" || !isAbsolute(outputPath)) {
    throw formError("invalid_output_path", "PDF form output path must be absolute");
  }
  await mkdir(dirname(outputPath), { recursive: true });
  try {
    await access(outputPath);
    throw formError("output_exists", `refusing to overwrite existing file: ${outputPath}`);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  try {
    await writeFile(outputPath, bytes, { flag: "wx" });
  } catch (error) {
    if (error.code === "EEXIST") throw formError("output_exists", `refusing to overwrite existing file: ${outputPath}`);
    throw error;
  }
}

function valuesMatch(actual, expected) {
  return JSON.stringify(actual) === JSON.stringify(expected);
}

export async function inspectPdfForm(sourcePath) {
  const document = await loadDocument(sourcePath);
  return inspectDocument(document);
}

export async function fillPdfForm(sourcePath, values, outputPath, { flatten = false } = {}) {
  if (!values || typeof values !== "object" || Array.isArray(values)) {
    throw formError("invalid_form_values", "form values must be an object keyed by field name");
  }
  if (typeof flatten !== "boolean") throw formError("invalid_form_options", "flatten must be a boolean");

  const document = await loadDocument(sourcePath);
  const before = inspectDocument(document);
  assertSafeInspection(before);
  if (before.signed) throw formError("signed_pdf", "signed PDFs cannot be modified or flattened");
  if (flatten && before.signatureFieldCount > 0) {
    throw formError("signature_field", "PDFs with signature fields cannot be flattened");
  }
  if (!before.hasAcroForm) throw formError("missing_form", "PDF contains no AcroForm fields");
  const fields = new Map(before.fields.map((field) => [field.name, field]));
  for (const name of Object.keys(values)) {
    const field = fields.get(name);
    if (!field) throw formError("unknown_form_field", `form field not found: ${name}`);
    applyFieldValue(document.getForm(), name, field, values[name]);
  }
  const form = document.getForm();
  try {
    form.updateFieldAppearances();
  } catch (error) {
    throw formError("form_appearance_error", `could not update form field appearance: ${error.message}`);
  }
  if (flatten) {
    form.flatten({ updateFieldAppearances: false });
    document.catalog.delete(NAME("AcroForm"));
  }

  const bytes = await document.save();
  await writeNewFile(outputPath, bytes);
  let reopened;
  let after;
  try {
    reopened = await loadDocument(outputPath);
    after = inspectDocument(reopened);
    if (flatten) {
      if (after.widgetCount !== 0 || after.hasAcroForm || after.fields.length !== 0) {
        throw formError("form_flatten_validation_failed", "flattened PDF still contains form fields or widgets");
      }
    } else {
      assertSafeInspection(after);
      const afterFields = new Map(after.fields.map((field) => [field.name, field]));
      for (const [name, value] of Object.entries(values)) {
        const field = before.fields.find((item) => item.name === name);
        const actual = afterFields.get(name)?.value;
        const expected = ["dropdown", "list"].includes(field?.type) && typeof value === "string" ? [value] : value;
        if (!valuesMatch(actual, expected)) {
          throw formError("form_value_validation_failed", `written value for field ${name} did not persist`);
        }
      }
      if (after.fields.some((field) => field.appearanceCount !== field.widgetCount)) {
        throw formError("form_appearance_validation_failed", "one or more form widgets have no normal appearance");
      }
    }
  } catch (error) {
    await unlink(outputPath).catch(() => {});
    throw error;
  }
  return {
    ok: true,
    output: resolve(outputPath),
    bytes: bytes.length,
    flattened: flatten,
    updatedFields: Object.keys(values),
    pages: reopened.getPageCount(),
    widgets: after.widgetCount,
  };
}
