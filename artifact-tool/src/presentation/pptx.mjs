import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import PptxGenJS from "pptxgenjs";
import { ArtifactToolError } from "../a1-range.mjs";
import { connectorPosition } from "./connectors.mjs";
import { defaultThemeColors, pixelsPerInch } from "./constants.mjs";
import { imagePlacement, exportedImageSource } from "./images.mjs";
import { pptxParagraphOptions, pptxTextValue, mapPptxPosition, pptxTableRows, pptxTableOptions, pptxColor, pptxTextColor, pptxFill, pptxLine, pptxImageOptions, mapPptxShapeOptions, pptxSlidePlaceholder, pptxPlaceholderType } from "./pptx-options.mjs";
import { applyPresentationTheme, mergePresetShapeText } from "./pptx-package.mjs";
import { pptxTextStyleOptions, textOptions } from "./text.mjs";

async function addSlideObjects(presentation, slideModel, presentationModel, masterNames) {
  const layoutMaster = masterNames.get(slideModel.layoutId);
  const slide = presentation.addSlide(layoutMaster);
  if (slideModel.background.fill !== "none") {
    slide.background = pptxFill(slideModel.background.fill, presentationModel.theme);
  }
  if (slideModel.notes) slide.addNotes(slideModel.notes);
  for (const object of slideModel.objects) {
    if (!presentationModel.view.placeholdersVisible && object.options?.placeholderType && !object.text) continue;
    if (object.kind === "text") {
      const options = textOptions(object.options);
      const { fill, line, ...textProps } = options;
      const placeholderOptions = pptxSlidePlaceholder(slideModel, object, presentationModel);
        slide.addText(pptxTextValue(object, presentationModel.theme), {
        ...mapPptxPosition(textProps),
        ...pptxParagraphOptions(object),
          objectName: `ruxex_text_${object.id}`,
          ...placeholderOptions,
        fontSize: textProps.fontSize * 0.75,
          ...(textProps.color !== undefined ? pptxTextColor(textProps.color, presentationModel.theme) : {}),
          ...(fill !== undefined ? { fill: pptxFill(fill, presentationModel.theme) } : {}),
          ...(line !== undefined ? { line: pptxLine(line, presentationModel.theme) } : {}),
      });
    }
    if (object.kind === "table") {
      slide.addTable(pptxTableRows(object, presentationModel.theme), pptxTableOptions(object));
    }
    if (object.kind === "image") {
      if (typeof object.src !== "string" || object.src.length === 0) throw new ArtifactToolError("image_generation_pending", "regenerate the prompt-based image before exporting the presentation");
      const imageSource = await exportedImageSource(object.src, object.options);
      const imageOptions = await imagePlacement(object.src, object.options);
      slide.addImage({
        ...(imageSource.src.startsWith("data:") ? { data: imageSource.src } : { path: imageSource.src }),
        ...(object.altText ? { altText: object.altText } : {}),
        ...pptxImageOptions({ ...imageOptions, hyperlink: object.hyperlink }),
      });
    }
    if (object.kind === "chart") {
      const chartOptions = mapPptxPosition(object.options);
      if (object.options.title !== undefined) chartOptions.showTitle = true;
      if (object.options.hasLegend !== undefined) chartOptions.showLegend = Boolean(object.options.hasLegend);
      if (!chartOptions.chartColors && object.series.some((series) => typeof series.fill === "string")) {
        chartOptions.chartColors = object.series.map((series, index) =>
          typeof series.fill === "string" ? pptxColor(series.fill, presentationModel.theme) : defaultThemeColors[`accent${index % 6 + 1}`].slice(1),
        );
      }
      slide.addChart(
        presentation.ChartType[object.type],
        object.series,
        chartOptions,
      );
    }
    if (object.kind === "shape") {
      const shapeTextMarker = `ruxex_shape_${object.id}`;
      const shapeGeometry = object.shape === "custom" || object.shape === "connector" ? (object.shape === "connector" ? "line" : "rect") : object.options.borderRadius !== undefined && object.shape === "rect" ? "roundRect" : object.shape;
      const connector = object.options.connector;
      const shapeOptions = {
        ...object.options,
        ...(connector ? connectorPosition(slideModel, object) : {}),
        ...(connector ? { line: {
          ...(object.options.line ?? {}),
          ...(connector.tail?.type ? { beginArrowType: connector.tail.type === "arrow" ? "triangle" : connector.tail.type } : {}),
          ...(connector.head?.type ? { endArrowType: connector.head.type === "arrow" ? "triangle" : connector.head.type } : {}),
        } } : {}),
        objectName: shapeTextMarker,
      };
      slide.addShape(presentation.ShapeType[shapeGeometry], mapPptxShapeOptions({
        ...shapeOptions,
      }, presentationModel.theme));
      if (object.text !== undefined) {
        const { textStyle = {}, ...textOptions } = object.options;
        const pptxTextStyle = pptxTextStyleOptions(textStyle);
        delete textOptions.fill;
        delete textOptions.line;
        slide.addText(pptxTextValue(object, presentationModel.theme), {
          ...mapPptxPosition(textOptions),
          ...pptxParagraphOptions(object),
          objectName: `${shapeTextMarker}_text`,
          ...pptxTextStyle,
          ...(Number.isFinite(textStyle.fontSize) ? { fontSize: textStyle.fontSize * 0.75 } : {}),
          ...(textStyle.color !== undefined ? pptxTextColor(textStyle.color, presentationModel.theme) : {}),
        });
      }
    }
  }
}

async function createPptxGenerator(presentationModel, options = {}) {
  if (presentationModel.shallowImport) {
    throw new ArtifactToolError(
      "unsupported_operation",
      "shallow PPTX imports cannot be exported until slide content is parsed",
    );
  }
  if (presentationModel.lossDiagnostics.length > 0 && options.acceptDiagnostics !== true) {
    throw new ArtifactToolError(
      "lossy_import",
      "loaded PPTX contains unsupported content; pass acceptDiagnostics to export",
    );
  }
  if (presentationModel.slides.items.some((slide) =>
    slide.size.width !== presentationModel.slideSize.width ||
    slide.size.height !== presentationModel.slideSize.height)) {
    throw new ArtifactToolError(
      "unsupported_slide_size",
      "PPTX export requires every slide to use the presentation slide size",
    );
  }
  const presentation = new PptxGenJS();
  presentation.theme = {
    headFontFace: presentationModel.theme.defaultFont,
    bodyFontFace: presentationModel.theme.defaultFont,
    lang: "en-US",
  };
  const { width, height } = presentationModel.slideSize;
  if (width !== 1280 || height !== 720) {
    presentation.defineLayout({
      name: "RUXEX_CUSTOM",
      width: width / pixelsPerInch,
      height: height / pixelsPerInch,
    });
    presentation.layout = "RUXEX_CUSTOM";
  } else {
    presentation.layout = "LAYOUT_WIDE";
  }
  const masterNames = new Map();
  for (const [index, layout] of presentationModel.layouts.items.entries()) {
    const nameToken = layout.name.replace(/[^\p{L}\p{N}_-]+/gu, "_").replace(/^_+|_+$/g, "") || "Layout";
    const masterName = `RUXEX_${nameToken}_${index + 1}`;
    const parentMaster = presentationModel.masters._items.find((master) => master.id === layout.parentMasterId);
    const masterBackground = parentMaster?.background?.ref
      ? [{ rect: { x: 0, y: 0, w: width, h: height, fill: pptxFill(parentMaster.background.ref, presentationModel.theme), line: { color: "FFFFFF", transparency: 100, width: 0 } } }]
      : [];
    const inheritedObjects = [...(parentMaster?.objects ?? []), ...layout._masterObjects, ...layout._objects].flatMap((object) => {
      const options = mapPptxShapeOptions(object.options ?? {}, presentationModel.theme);
      if (object.kind === "text") {
        const textOptions = mapPptxPosition(object.options ?? {});
        const textStyle = object.options?.textStyle ?? {};
        if (textStyle.fontSize !== undefined) textOptions.fontSize = Number(textStyle.fontSize) * 0.75;
        if (textStyle.color !== undefined) Object.assign(textOptions, pptxTextColor(textStyle.color, presentationModel.theme));
        if (textStyle.fontFace !== undefined) textOptions.fontFace = textStyle.fontFace;
        if (textStyle.bold !== undefined) textOptions.bold = textStyle.bold;
        if (textStyle.italic !== undefined) textOptions.italic = textStyle.italic;
        return [{ text: { text: object.text ?? "", options: textOptions } }];
      }
      const shapeType = object.shape === "line" ? "line" : "rect";
      return [{ [shapeType]: options }];
    });
    const objects = [...masterBackground, ...inheritedObjects, ...layout._placeholders.flatMap((item) => {
      const position = mapPptxPosition(item.position);
      const style = { ...item.style };
      if (Number.isFinite(style.fontSize)) style.fontSize *= 0.75;
      if (style.color !== undefined) style.color = pptxColor(style.color, presentationModel.theme);
      if (style.fill !== undefined) style.fill = pptxFill(style.fill, presentationModel.theme);
      if (style.line !== undefined) style.line = pptxLine(style.line, presentationModel.theme);
      delete style.customPaths;
      const type = pptxPlaceholderType(item.type);
      return [{
        placeholder: {
          text: item.text || "",
          options: {
            name: item.name ?? `${item.type}-${item.index}`,
            type,
            _placeholderIdx: item.index,
            ...position,
            ...style,
          },
        },
      }];
    })];
    presentation.defineSlideMaster({ title: masterName, objects });
    masterNames.set(layout.id, masterName);
  }
  presentation.author = "Ruxex";
  presentation.subject = presentationModel.title;
  for (const slide of presentationModel.slides.items) await addSlideObjects(presentation, slide, presentationModel, masterNames);
  return presentation;
}

export async function exportPresentationPptxBytes(presentationModel, options = {}) {
  const presentation = await createPptxGenerator(presentationModel, options);
  const bytes = Buffer.from(await presentation.write({ outputType: "nodebuffer" }));
  return mergePresetShapeText(await applyPresentationTheme(bytes, presentationModel.theme), presentationModel);
}

export async function exportPresentationPptx(presentationModel, outputPath, options = {}) {
  const presentation = await createPptxGenerator(presentationModel, options);
  await mkdir(dirname(outputPath), { recursive: true });
  await presentation.writeFile({ fileName: outputPath });
  return { ok: true, format: "pptx", output: outputPath };
}
