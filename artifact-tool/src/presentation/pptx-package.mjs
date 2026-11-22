import JSZip from "jszip";
import { ArtifactToolError } from "../a1-range.mjs";
import { resolveColorSpec } from "./colors.mjs";
import { resolveImageBorderRadius, pptxImageCrop } from "./images.mjs";
import { pptxPlaceholderType, pptxColor } from "./pptx-options.mjs";
import { xmlEscape } from "./xml.mjs";

function normalizePlaceholderIndexes(xml, layout) {
  if (!layout) return xml;
  return xml.replace(/<p:ph\b[^>]*>/g, (tag) => {
    const nativeType = /\btype="([^"]+)"/.exec(tag)?.[1];
    const encodedIndex = Number(/\bidx="(\d+)"/.exec(tag)?.[1]);
    const encodedPlaceholder = Number.isInteger(encodedIndex) && encodedIndex >= 100
      ? layout._placeholders[encodedIndex - 100]
      : undefined;
    const placeholder = encodedPlaceholder && (!nativeType || pptxPlaceholderType(encodedPlaceholder.type) === nativeType)
      ? encodedPlaceholder
      : layout._placeholders.find((item) => pptxPlaceholderType(item.type) === nativeType && item.index === encodedIndex);
    if (!placeholder) return tag;
    let updated = /\bidx="[^"]*"/.test(tag)
      ? tag.replace(/\bidx="[^"]*"/, `idx="${placeholder.index}"`)
      : tag.replace(/<p:ph\b/, `<p:ph idx="${placeholder.index}"`);
    const expectedType = pptxPlaceholderType(placeholder.type);
    updated = /\btype="[^"]*"/.test(updated)
      ? updated.replace(/\btype="[^"]*"/, `type="${expectedType}"`)
      : updated.replace(/<p:ph\b/, `<p:ph type="${expectedType}"`);
    return updated;
  });
}

function applyParagraphMetadata(textBody, paragraphs = []) {
  if (!Array.isArray(paragraphs) || paragraphs.length === 0) return textBody;
  let index = -1;
  return textBody.replace(/<a:p(?:\s[^>]*)?>[\s\S]*?<\/a:p>/g, (paragraph) => {
    index += 1;
    const metadata = paragraphs[index] ?? {};
    const existing = paragraph.match(/<a:pPr\b([^>]*)>([\s\S]*?)<\/a:pPr>|<a:pPr\b([^>]*)\/>/);
    const attrs = existing?.[1] ?? existing?.[3] ?? "";
    let children = existing?.[2] ?? "";
    let updatedAttrs = attrs.replace(/\s+(?:marL|indent)="[^"]*"/g, "");
    if (Number.isFinite(metadata.marginLeft)) updatedAttrs += ` marL="${Math.round(metadata.marginLeft * 9525)}"`;
    if (Number.isFinite(metadata.indent)) updatedAttrs += ` indent="${Math.round(metadata.indent * 9525)}"`;
    children = children.replace(/<a:bu(?:None|Char|AutoNum)\b[^>]*\/>/g, "");
    const bullet = typeof metadata.bulletCharacter === "string" && metadata.bulletCharacter.length > 0
      ? `<a:buChar char="${xmlEscape(metadata.bulletCharacter)}"/>`
      : "<a:buNone/>";
    const spacing = (tag, key) => {
      children = children.replace(new RegExp(`<a:${tag}\\b[^>]*>[\\s\\S]*?<\\/a:${tag}>|<a:${tag}\\b[^>]*/>`, "g"), "");
      return Number.isFinite(metadata[key]) ? `<a:${tag}><a:spcPts val="${Math.round(metadata[key] * 75)}"/></a:${tag}>` : "";
    };
    children = children.replace(/<a:spcBef\b[^>]*>[\s\S]*?<\/a:spcBef>|<a:spcBef\b[^>]*\/>/g, "");
    children = children.replace(/<a:spcAft\b[^>]*>[\s\S]*?<\/a:spcAft>|<a:spcAft\b[^>]*\/>/g, "");
    children = bullet + spacing("spcBef", "spaceBefore") + spacing("spcAft", "spaceAfter") + children;
    const pPr = existing
      ? `<a:pPr${updatedAttrs}>${children}</a:pPr>`
      : `<a:pPr${updatedAttrs}>${bullet}${spacing("spcBef", "spaceBefore")}${spacing("spcAft", "spaceAfter")}</a:pPr>`;
    return existing ? paragraph.replace(existing[0], pPr) : paragraph.replace(/(<a:p(?:\s[^>]*)?>)/, `$1${pPr}`);
  });
}

function customPathsDrawingMl(paths) {
  const emu = (value) => Math.round(value * 9525);
  const pathXml = paths.map((path) => {
    const commands = path.commands.map((command) => {
      if (command.moveTo) return `<a:moveTo><a:pt x="${emu(command.moveTo.x)}" y="${emu(command.moveTo.y)}"/></a:moveTo>`;
      if (command.lineTo) return `<a:lnTo><a:pt x="${emu(command.lineTo.x)}" y="${emu(command.lineTo.y)}"/></a:lnTo>`;
      if (command.quadBezTo) return `<a:quadBezTo><a:pt x="${emu(command.quadBezTo.x1)}" y="${emu(command.quadBezTo.y1)}"/><a:pt x="${emu(command.quadBezTo.x)}" y="${emu(command.quadBezTo.y)}"/></a:quadBezTo>`;
      if (command.cubicBezTo) return `<a:cubicBezTo><a:pt x="${emu(command.cubicBezTo.x1)}" y="${emu(command.cubicBezTo.y1)}"/><a:pt x="${emu(command.cubicBezTo.x2)}" y="${emu(command.cubicBezTo.y2)}"/><a:pt x="${emu(command.cubicBezTo.x)}" y="${emu(command.cubicBezTo.y)}"/></a:cubicBezTo>`;
      return "<a:close/>";
    }).join("");
    return `<a:path w="${emu(path.width)}" h="${emu(path.height)}" fill="norm" stroke="1">${commands}</a:path>`;
  }).join("");
  return `<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="l" t="t" r="r" b="b"/><a:pathLst>${pathXml}</a:pathLst></a:custGeom>`;
}

function gradientFillDrawingMl(fill, theme) {
  const stops = fill.stops.map((stop) => {
    const color = resolveColorSpec(stop.color, theme);
    const alpha = color.opacity < 1 ? `<a:alpha val="${Math.round(color.opacity * 100000)}"/>` : "";
    return `<a:gs pos="${Math.round(stop.offset)}"><a:srgbClr val="${pptxColor(color.color, theme)}">${alpha}</a:srgbClr></a:gs>`;
  }).join("");
  const kind = fill.gradientKind === "path"
    ? `<a:path path="${xmlEscape(fill.pathType ?? "circle")}"/>${fill.fillRect ? `<a:fillToRect${Object.entries(fill.fillRect).map(([key, value]) => ` ${key}="${Math.round(value)}"`).join("")}/>` : ""}`
    : `<a:lin ang="${Math.round(((fill.angleDeg ?? 0) % 360 + 360) % 360 * 60000)}" scaled="1"/>`;
  return `<a:gradFill rotWithShape="1"><a:gsLst>${stops}</a:gsLst>${kind}<a:tileRect/></a:gradFill>`;
}

function patternFillDrawingMl(fill, theme) {
  const aliases = { diagonalCross: "diagCross", downwardDiagonal: "dnDiag", upwardDiagonal: "upDiag", lightDown: "ltDnDiag", lightUp: "ltUpDiag", darkDown: "dkDnDiag", darkUp: "dkUpDiag" };
  const pattern = aliases[fill.pattern.type] ?? fill.pattern.type;
  const foreground = resolveColorSpec(fill.pattern.color ?? "#000000", theme);
  const background = resolveColorSpec(fill.color, theme);
  const colorXml = (resolved) => `<a:srgbClr val="${pptxColor(resolved.color, theme)}">${resolved.opacity < 1 ? `<a:alpha val="${Math.round(resolved.opacity * 100000)}"/>` : ""}</a:srgbClr>`;
  return `<a:pattFill prst="${xmlEscape(pattern)}"><a:fgClr>${colorXml(foreground)}</a:fgClr><a:bgClr>${colorXml(background)}</a:bgClr></a:pattFill>`;
}

function imageFillDrawingMl(fill, relationshipId) {
  const attrs = (values = {}) => Object.entries(values).map(([key, value]) => ` ${key}="${Math.round(value)}"`).join("");
  const alpha = fill.alphaModFix === undefined ? "" : `<a:alphaModFix amt="${Math.round(fill.alphaModFix)}"/>`;
  const sourceRect = fill.srcRect ? `<a:srcRect${attrs(fill.srcRect)}/>` : "";
  const fillRect = fill.fillRect ? `<a:fillRect${attrs(fill.fillRect)}/>` : "<a:fillRect/>";
  const stretchRect = fill.stretchFillRect ? `<a:fillRect${attrs(fill.stretchFillRect)}/>` : "";
  return `<a:blipFill>${sourceRect}<a:blip r:embed="${xmlEscape(relationshipId)}">${alpha}</a:blip><a:stretch>${fillRect}${stretchRect}</a:stretch></a:blipFill>`;
}

export async function applyPresentationTheme(bytes, theme) {
  const zip = await JSZip.loadAsync(bytes);
  const part = zip.file("ppt/theme/theme1.xml");
  if (!part) return bytes;
  let xml = await part.async("string");
  const colors = theme._colorScheme.themeColors;
  const name = xmlEscape(theme._colorScheme.name);
  xml = xml.replace(/<a:clrScheme\b([^>]*)>/, (_tag, attributes) =>
    "<a:clrScheme" + attributes.replace(/\s+name="[^"]*"/, "") + " name=\"" + name + "\">");
  const themeEntries = [
    ["dk1", "tx1"], ["dk2", "tx2"], ["lt1", "bg1"], ["lt2", "bg2"],
    ...["accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"].map((key) => [key, key]),
  ];
  for (const [tag, key] of themeEntries) {
    const raw = colors[key];
    const color = typeof raw === "string" ? raw : raw?.color;
    if (typeof color !== "string") continue;
    const value = color.replace(/^#/, "").toUpperCase();
    if (!/^[0-9A-F]{6}$/.test(value)) continue;
    const expression = new RegExp(`<a:${tag}\\b[^>]*>[\\s\\S]*?<\\/a:${tag}>|<a:${tag}\\b[^>]*/>`);
    xml = xml.replace(expression, `<a:${tag}><a:srgbClr val="${value}"/></a:${tag}>`);
  }
  zip.file("ppt/theme/theme1.xml", xml);
  return Buffer.from(await zip.generateAsync({ type: "nodebuffer" }));
}

function findPptxShapeForModel(xml, object) {
  const shapes = [...xml.matchAll(/<p:sp(?:\s[^>]*)?>[\s\S]*?<\/p:sp>/g)].map(([shape]) => shape);
  const marker = `ruxex_shape_${object.id}`;
  const marked = shapes.find((shape) => shape.includes(`name="${marker}"`));
  if (marked) return marked;
  const xfrm = object.options ?? {};
  const expected = [xfrm.x, xfrm.y, xfrm.w, xfrm.h].map((value) => Number.isFinite(value) ? Math.round(value * 9525) : undefined);
  if (expected.some((value) => value === undefined)) return undefined;
  const geometry = object.shape === "rect" && xfrm.borderRadius !== undefined ? "roundRect" : object.shape;
  return shapes.find((shape) => {
    const transform = /<a:xfrm\b[^>]*>([\s\S]*?)<\/a:xfrm>/.exec(shape)?.[1];
    const off = transform && /<a:off\b([^>]*)\/?\s*>/.exec(transform)?.[1];
    const ext = transform && /<a:ext\b([^>]*)\/?\s*>/.exec(transform)?.[1];
    if (!off || !ext) return false;
    const actual = ["x", "y"].map((key) => Number(new RegExp(`\\b${key}="(-?\\d+)"`).exec(off)?.[1]))
      .concat(["cx", "cy"].map((key) => Number(new RegExp(`\\b${key}="(\\d+)"`).exec(ext)?.[1])));
    if (actual.some((value, index) => !Number.isFinite(value) || Math.abs(value - expected[index]) > 2)) return false;
    if (!geometry) return true;
    const actualGeometry = /<a:prstGeom\b[^>]*\bprst="([^"]+)"/.exec(shape)?.[1];
    return actualGeometry === geometry || (geometry === "custom" && actualGeometry === "rect");
  });
}

export async function mergePresetShapeText(bytes, presentationModel) {
  const zip = await JSZip.loadAsync(bytes);
  let changed = false;
  for (const [slideIndex, slide] of presentationModel.slides.items.entries()) {
    const part = zip.file(`ppt/slides/slide${slideIndex + 1}.xml`);
    if (!part) continue;
    let xml = await part.async("string");
    const backgroundFill = slide.background.fill;
    const customBackgroundFill = backgroundFill?.type === "gradient"
      ? gradientFillDrawingMl(backgroundFill, presentationModel.theme)
      : backgroundFill?.type === "solid" && backgroundFill.pattern
        ? patternFillDrawingMl(backgroundFill, presentationModel.theme)
        : undefined;
    if (customBackgroundFill) {
      const backgroundPart = /<p:bg(?:\s[^>]*)?>[\s\S]*?<\/p:bg>/.exec(xml)?.[0];
      if (backgroundPart) {
        const updatedBackground = backgroundPart.replace(/<p:bgPr\b([^>]*)>([\s\S]*?)<\/p:bgPr>/, (_match, attributes, children) => {
          const retained = children.replace(/<a:solidFill\b[^>]*>[\s\S]*?<\/a:solidFill>|<a:solidFill\b[^>]*\/>|<a:gradFill\b[^>]*>[\s\S]*?<\/a:gradFill>|<a:pattFill\b[^>]*>[\s\S]*?<\/a:pattFill>/g, "");
          return `<p:bgPr${attributes}>${customBackgroundFill}${retained}</p:bgPr>`;
        });
        if (updatedBackground !== backgroundPart) {
          xml = xml.replace(backgroundPart, updatedBackground);
          changed = true;
        }
      } else {
        xml = xml.replace("<p:spTree>", `<p:bg><p:bgPr>${customBackgroundFill}<a:effectLst/></p:bgPr></p:bg><p:spTree>`);
        changed = true;
      }
    }
    xml = normalizePlaceholderIndexes(xml, presentationModel.layouts.getItem(slide.layout, false));
    const shapeIds = new Map([...xml.matchAll(/<p:sp(?:\s[^>]*)?>[\s\S]*?<\/p:sp>/g)].map(([shape]) => {
      const id = /<p:cNvPr\b[^>]*\bid="(\d+)"/.exec(shape)?.[1];
      const name = /<p:cNvPr\b[^>]*\bname="([^"]*)"/.exec(shape)?.[1];
      return [name, id];
    }).filter(([name, id]) => name && id));
    for (const object of slide.objects.filter((candidate) => candidate.options.connector?.fromId || candidate.options.connector?.toId)) {
      const marker = `ruxex_shape_${object.id}`;
      const shape = [...xml.matchAll(/<p:sp(?:\s[^>]*)?>[\s\S]*?<\/p:sp>/g)].map(([item]) => item).find((item) => item.includes(`name="${marker}"`));
      const from = object.options.connector.fromId ? shapeIds.get(`ruxex_shape_${object.options.connector.fromId}`) ?? shapeIds.get(`ruxex_text_${object.options.connector.fromId}`) : undefined;
      const to = object.options.connector.toId ? shapeIds.get(`ruxex_shape_${object.options.connector.toId}`) ?? shapeIds.get(`ruxex_text_${object.options.connector.toId}`) : undefined;
      if (!shape || (object.options.connector.fromId && !from) || (object.options.connector.toId && !to)) continue;
      const connector = object.options.connector;
      const site = (index, side, fallback) => index ?? ({ top: 0, right: 1, bottom: 2, left: 3 }[side] ?? fallback);
      const startSite = site(connector.fromIdx, connector.fromSide, 1);
      const endSite = site(connector.toIdx, connector.toSide, 3);
      const kind = connector.kind ?? "straight";
      const geometry = kind === "curved" ? "curvedConnector3"
        : kind.startsWith("elbow") ? `bentConnector${kind.slice(5) || "3"}`
          : "straightConnector1";
      const updated = shape
        .replace(/<p:nvSpPr\b([^>]*)>/, "<p:nvCxnSpPr$1>")
        .replace("</p:nvSpPr>", "</p:nvCxnSpPr>")
        .replace(/<p:cNvSpPr\s*\/>/, `<p:cNvCxnSpPr>${from ? `<a:stCxn id="${from}" idx="${startSite}"/>` : ""}${to ? `<a:endCxn id="${to}" idx="${endSite}"/>` : ""}</p:cNvCxnSpPr>`)
        .replace(/<p:cNvSpPr\b([^>]*)>([\s\S]*?)<\/p:cNvSpPr>/, `<p:cNvCxnSpPr$1>${from ? `<a:stCxn id="${from}" idx="${startSite}"/>` : ""}${to ? `<a:endCxn id="${to}" idx="${endSite}"/>` : ""}$2</p:cNvCxnSpPr>`)
        .replace(/<a:prstGeom\b([^>]*)\bprst="[^"]*"/, `<a:prstGeom$1prst="${geometry}"`)
        .replace(/<a:ln\b([^>]*)>/, (_tag, attributes) => `<a:ln${attributes.replace(/\s+cap="[^"]*"/g, "")}${connector.cap ? ` cap="${connector.cap === "round" ? "rnd" : connector.cap === "square" ? "sq" : "flat"}"` : ""}>`)
        .replace(/<a:ln\b[^>]*>[\s\S]*?<\/a:ln>/, (line) => connector.join ? line.replace(/(<\/a:ln>)/, `${connector.join === "round" ? "<a:round/>" : connector.join === "bevel" ? "<a:bevel/>" : "<a:miter lim=\"800000\"/>"}$1`) : line)
        .replace(/^<p:sp\b/, "<p:cxnSp")
        .replace(/<\/p:sp>$/, "</p:cxnSp>");
      if (updated !== shape) {
        xml = xml.replace(shape, updated);
        changed = true;
      }
    }
    for (const [objectIndex, object] of slide.objects.entries()) {
      if (object.kind !== "shape" || object.text === undefined) continue;
      const marker = `ruxex_shape_${object.id}`;
      const textMarker = `${marker}_text`;
      const shapes = [...xml.matchAll(/<p:sp(?:\s[^>]*)?>[\s\S]*?<\/p:sp>/g)].map(([shape]) => shape);
      const shapeXml = shapes.find((shape) => shape.includes(`name="${marker}"`));
      const textXml = shapes.find((shape) => shape.includes(`name="${textMarker}"`));
      let textBody = textXml?.match(/<p:txBody(?:\s[^>]*)?>[\s\S]*?<\/p:txBody>/)?.[0];
      if (!shapeXml || !textXml || !textBody) continue;
      textBody = applyParagraphMetadata(textBody, object.textParagraphs);
      const visibleName = object.options?.name ?? `Shape ${objectIndex + 1}`;
      const mergedShape = shapeXml
        .replace(`name="${marker}"`, `name="${xmlEscape(visibleName)}"`)
        .replace("</p:sp>", `${textBody}</p:sp>`);
      xml = xml.replace(shapeXml, mergedShape).replace(textXml, "");
      changed = true;
    }
    for (const object of slide.objects.filter((candidate) => candidate.kind === "text" && candidate.textParagraphs?.length)) {
      const marker = `ruxex_text_${object.id}`;
      const shapes = [...xml.matchAll(/<p:sp(?:\s[^>]*)?>[\s\S]*?<\/p:sp>/g)].map(([shape]) => shape);
      const shape = shapes.find((item) => item.includes(`name="${marker}"`));
      if (!shape) continue;
      const body = shape.match(/<p:txBody(?:\s[^>]*)?>[\s\S]*?<\/p:txBody>/)?.[0];
      if (!body) continue;
      const updatedBody = applyParagraphMetadata(body, object.textParagraphs);
      if (updatedBody !== body) {
        xml = xml.replace(shape, shape.replace(body, updatedBody));
        changed = true;
      }
    }
    for (const object of slide.objects.filter((candidate) => candidate.kind === "shape" && candidate.shape === "custom" && candidate.options.customPaths)) {
      const marker = `ruxex_shape_${object.id}`;
      const shape = [...xml.matchAll(/<p:sp(?:\s[^>]*)?>[\s\S]*?<\/p:sp>/g)].map(([item]) => item).find((item) => item.includes(`name="${marker}"`));
      if (!shape) continue;
      const updated = shape.replace(/<a:prstGeom\b[^>]*>[\s\S]*?<\/a:prstGeom>|<a:prstGeom\b[^>]*\/>/, customPathsDrawingMl(object.options.customPaths));
      if (updated !== shape) {
        xml = xml.replace(shape, updated);
        changed = true;
      }
    }
    for (const object of slide.objects.filter((candidate) => candidate.kind === "shape" && candidate.options.fill?.type === "gradient")) {
      const shape = findPptxShapeForModel(xml, object);
      if (!shape) continue;
      const properties = shape.match(/<p:spPr(?:\s[^>]*)?>[\s\S]*?<\/p:spPr>/)?.[0];
      if (!properties) continue;
      const updatedProperties = properties.replace(/<a:solidFill\b[^>]*>[\s\S]*?<\/a:solidFill>|<a:solidFill\b[^>]*\/>/, gradientFillDrawingMl(object.options.fill, presentationModel.theme));
      if (updatedProperties !== properties) {
        xml = xml.replace(shape, shape.replace(properties, updatedProperties));
        changed = true;
      }
    }
    for (const object of slide.objects.filter((candidate) => candidate.kind === "shape" && candidate.options.fill?.type === "solid" && candidate.options.fill.pattern)) {
      const shape = findPptxShapeForModel(xml, object);
      const properties = shape?.match(/<p:spPr(?:\s[^>]*)?>[\s\S]*?<\/p:spPr>/)?.[0];
      if (!shape || !properties) continue;
      const updatedProperties = properties.replace(/<a:solidFill\b[^>]*>[\s\S]*?<\/a:solidFill>|<a:solidFill\b[^>]*\/>/, patternFillDrawingMl(object.options.fill, presentationModel.theme));
      if (updatedProperties !== properties) {
        xml = xml.replace(shape, shape.replace(properties, updatedProperties));
        changed = true;
      }
    }
    for (const object of slide.objects.filter((candidate) => candidate.kind === "shape" && (candidate.options.line?.fill?.type === "gradient" || (candidate.options.line?.fill?.type === "solid" && candidate.options.line.fill.pattern)))) {
      const shape = findPptxShapeForModel(xml, object);
      const properties = shape?.match(/<p:spPr(?:\s[^>]*)?>[\s\S]*?<\/p:spPr>/)?.[0];
      const line = properties?.match(/<a:ln\b[^>]*>[\s\S]*?<\/a:ln>|<a:ln\b[^>]*\/>/)?.[0];
      if (!shape || !properties || !line) continue;
      const fill = object.options.line.fill.type === "gradient"
        ? gradientFillDrawingMl(object.options.line.fill, presentationModel.theme)
        : patternFillDrawingMl(object.options.line.fill, presentationModel.theme);
      const updatedLine = /<a:solidFill\b[^>]*>[\s\S]*?<\/a:solidFill>|<a:solidFill\b[^>]*\/>/.test(line)
        ? line.replace(/<a:solidFill\b[^>]*>[\s\S]*?<\/a:solidFill>|<a:solidFill\b[^>]*\/>/, fill)
        : line.replace(/(<a:ln\b[^>]*>)/, `$1${fill}`);
      if (updatedLine !== line) {
        xml = xml.replace(shape, shape.replace(line, updatedLine));
        changed = true;
      }
    }
    const imageFills = slide.objects.filter((candidate) => candidate.kind === "shape" && candidate.options.fill?.type === "image");
    if (imageFills.length > 0) {
      const rels = zip.file(`ppt/slides/_rels/slide${slideIndex + 1}.xml.rels`);
      const relationXml = rels ? await rels.async("string") : "";
      const pictureEmbeds = [...xml.matchAll(/<p:pic\b[^>]*>[\s\S]*?<\/p:pic>/g)].map(([picture]) => /<a:blip\b[^>]*\br:embed="([^"]+)"/.exec(picture)?.[1]);
      const images = slide.objects.filter((candidate) => candidate.kind === "image");
      for (const object of imageFills) {
        const imageIndex = images.findIndex((image) => image.id === object.options.fill.imageReference.id);
        const relationshipId = imageIndex >= 0 ? pictureEmbeds[imageIndex] : undefined;
        if (!relationshipId || !relationXml.includes(`Id="${relationshipId}"`)) throw new ArtifactToolError("invalid_fill_reference", `image fill reference cannot be resolved in PPTX output: ${object.options.fill.imageReference.id}`);
        const shape = findPptxShapeForModel(xml, object);
        const properties = shape?.match(/<p:spPr(?:\s[^>]*)?>[\s\S]*?<\/p:spPr>/)?.[0];
        if (!shape || !properties) continue;
        const drawingMl = imageFillDrawingMl(object.options.fill, relationshipId);
        const updatedProperties = properties.replace(/<a:solidFill\b[^>]*>[\s\S]*?<\/a:solidFill>|<a:solidFill\b[^>]*\/>|<a:noFill\s*\/>/, drawingMl);
        if (updatedProperties !== properties) {
          xml = xml.replace(shape, shape.replace(properties, updatedProperties));
          changed = true;
        }
      }
    }
    const images = slide.objects.filter((object) => object.kind === "image");
    for (let imageIndex = 0; imageIndex < images.length; imageIndex += 1) {
      const object = images[imageIndex];
      const crop = await pptxImageCrop(object.src, object.options);
      const pictures = [...xml.matchAll(/<p:pic(?:\s[^>]*)?>[\s\S]*?<\/p:pic>/g)].map(([picture]) => picture);
      const picture = pictures[imageIndex];
      if (!picture) continue;
      const attributes = Object.entries(crop)
        .map(([edge, value]) => `${edge === "left" ? "l" : edge === "right" ? "r" : edge === "top" ? "t" : "b"}="${Math.round(value * 100000)}"`)
        .join(" ");
      let croppedPicture = picture;
      if (Object.values(crop).some((value) => value !== 0)) {
        croppedPicture = croppedPicture.replace(/<p:blipFill(?:\s[^>]*)?>[\s\S]*?<\/p:blipFill>/, (fill) => {
          const srcRect = `<a:srcRect ${attributes}/>`;
          if (/<a:srcRect\b[^>]*\/>/.test(fill)) return fill.replace(/<a:srcRect\b[^>]*\/>/, srcRect);
          return fill.replace(/(<a:stretch\b)/, `${srcRect}$1`);
        });
      }
      const geometry = object.options.geometry ?? (object.options.borderRadius ? "roundRect" : "rect");
      if (geometry !== "rect") {
        croppedPicture = croppedPicture.replace(/<a:prstGeom\b([^>]*)\bprst="[^"]*"/, `<a:prstGeom$1prst="${xmlEscape(geometry)}"`);
      }
      if (geometry === "roundRect" && object.options.borderRadius !== undefined) {
        const { w, h } = object.options;
        if (Number.isFinite(w) && Number.isFinite(h) && Math.min(w, h) > 0) {
          const radius = resolveImageBorderRadius(object.options.borderRadius, Math.min(w, h));
          const adjustment = Math.round(Math.min(0.5, radius / Math.min(w, h)) * 100000);
          croppedPicture = croppedPicture.replace(/(<a:prstGeom\b[^>]*prst="roundRect"[^>]*>)<a:avLst\s*(?:\/>|>\s*<\/a:avLst>)/, `$1<a:avLst><a:gd name="adj" fmla="val ${adjustment}"/></a:avLst>`);
        }
      }
      if (croppedPicture !== picture) {
        xml = xml.replace(picture, croppedPicture);
        changed = true;
      }
    }
    const styledTables = slide.objects.filter((object) => object.kind === "table" && object.options.style);
    if (styledTables.length > 0) {
      const tables = [...xml.matchAll(/<a:tbl(?:\s[^>]*)?>[\s\S]*?<\/a:tbl>/g)].map(([table]) => table);
      for (const [index, object] of styledTables.entries()) {
        const table = tables[index];
        if (!table) continue;
        const rawId = object.options.style.trim();
        const styleId = /^\{?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\}?$/i.test(rawId)
          ? rawId.replace(/^\{?/, "{").replace(/\}?$/, "}").toUpperCase()
          : rawId;
        const styled = table.includes("<a:tblPr/>")
          ? table.replace("<a:tblPr/>", `<a:tblPr><a:tableStyleId val="${xmlEscape(styleId)}"/></a:tblPr>`)
          : table.replace(/<a:tblPr\b([^>]*)>/, `<a:tblPr$1><a:tableStyleId val="${xmlEscape(styleId)}"/>`);
        xml = xml.replace(table, styled);
        changed ||= styled !== table;
      }
    }
    if (xml !== await part.async("string")) zip.file(`ppt/slides/slide${slideIndex + 1}.xml`, xml);
  }
  const viewPart = zip.file("ppt/viewProps.xml");
  if (viewPart) {
    let viewXml = await viewPart.async("string");
    const guides = presentationModel.view.guidesVisible ? "1" : "0";
    viewXml = viewXml.replace(/<p:cSldViewPr\b([^>]*)>/, (_tag, attributes) => {
      const updated = attributes.replace(/\s+showGuides="[^"]*"/, "");
      return `<p:cSldViewPr${updated} showGuides="${guides}">`;
    });
    viewXml = viewXml.replace(/<p:gridSpacing\b[^>]*\/>/, `<p:gridSpacing cx="${presentationModel.view.gridSpacingCxEmu}" cy="${presentationModel.view.gridSpacingCyEmu}"/>`);
    if (viewXml !== await viewPart.async("string")) {
      zip.file("ppt/viewProps.xml", viewXml);
      changed = true;
    }
  }
  const patchedLayouts = new Set();
  for (const [index, slide] of presentationModel.slides.items.entries()) {
    const layout = presentationModel.layouts.getItem(slide.layout, false);
    if (!layout) continue;
    const rels = zip.file(`ppt/slides/_rels/slide${index + 1}.xml.rels`);
    if (!rels) continue;
    const relsXml = await rels.async("string");
    const relationship = [...relsXml.matchAll(/<Relationship\b[^>]*>/g)]
      .map(([tag]) => tag)
      .find((tag) => /\/slideLayout$/.test(/\bType="([^"]+)"/.exec(tag)?.[1] ?? ""));
    const target = relationship && /\bTarget="([^"]+)"/.exec(relationship)?.[1];
    if (!target) continue;
    const layoutPartName = resolvePackageTarget(target, "ppt/slides");
    if (patchedLayouts.has(layoutPartName)) continue;
    const layoutPart = zip.file(layoutPartName);
    if (!layoutPart) continue;
    let layoutXml = await layoutPart.async("string");
    layoutXml = normalizePlaceholderIndexes(layoutXml, layout);
    for (const item of layout._placeholders) {
      const nativeType = pptxPlaceholderType(item.type);
      const shape = [...layoutXml.matchAll(/<p:sp(?:\s[^>]*)?>[\s\S]*?<\/p:sp>/g)]
        .map(([entry]) => entry)
        .find((entry) => {
          const match = /<p:ph\b([^>]*)>/.exec(entry);
          return match && /\btype="([^"]+)"/.exec(match[1])?.[1] === nativeType && Number(/\bidx="(\d+)"/.exec(match[1])?.[1]) === item.index;
        });
      if (!shape) continue;
      let updated = shape;
      if (item.geometry === "custom" && item.style.customPaths) {
        updated = updated.replace(/<a:prstGeom\b[^>]*>[\s\S]*?<\/a:prstGeom>|<a:prstGeom\b[^>]*\/>/, customPathsDrawingMl(item.style.customPaths));
      } else if (item.geometry !== "textbox") {
        updated = updated.replace(/(<a:prstGeom\b[^>]*\bprst=")[^"]+"/, `$1${xmlEscape(item.geometry)}"`);
      }
      if (updated !== shape) layoutXml = layoutXml.replace(shape, updated);
    }
    const marker = `RUXEX_LAYOUT - ${layout.name}`;
    layoutXml = layoutXml.replace(/<p:cSld\b([^>]*)>/, (_tag, attributes) => {
      const updated = attributes.replace(/\s+name="[^"]*"/, "");
      return `<p:cSld${updated} name="${xmlEscape(marker)}">`;
    });
    zip.file(layoutPartName, layoutXml);
    patchedLayouts.add(layoutPartName);
    changed = true;
  }
  const patchedMasterParts = new Set();
  for (const [slideIndex, slide] of presentationModel.slides.items.entries()) {
    const layout = presentationModel.layouts.getItem(slide.layout, false);
    const masterModel = layout && presentationModel.masters._items.find((item) => item.id === layout.parentMasterId);
    if (!layout || !masterModel || patchedMasterParts.has(masterModel.id)) continue;
    const slideRels = zip.file(`ppt/slides/_rels/slide${slideIndex + 1}.xml.rels`);
    if (!slideRels) continue;
    const slideRelsXml = await slideRels.async("string");
    const layoutTarget = [...slideRelsXml.matchAll(/<Relationship\b[^>]*>/g)].map(([tag]) => tag)
      .find((tag) => /\/slideLayout$/.test(/\bType="([^"]+)"/.exec(tag)?.[1] ?? ""));
    const layoutPath = layoutTarget && resolvePackageTarget(/\bTarget="([^"]+)"/.exec(layoutTarget)?.[1] ?? "", "ppt/slides");
    if (!layoutPath) continue;
    const layoutRelsPath = `${layoutPath.slice(0, layoutPath.lastIndexOf("/"))}/_rels/${layoutPath.slice(layoutPath.lastIndexOf("/") + 1)}.rels`;
    const layoutRels = zip.file(layoutRelsPath);
    if (!layoutRels) continue;
    const layoutRelsXml = await layoutRels.async("string");
    const masterRelationship = [...layoutRelsXml.matchAll(/<Relationship\b[^>]*>/g)].map(([tag]) => tag)
      .find((tag) => /\/slideMaster$/.test(/\bType="([^"]+)"/.exec(tag)?.[1] ?? ""));
    const masterTarget = masterRelationship && /\bTarget="([^"]+)"/.exec(masterRelationship)?.[1];
    const masterPath = masterTarget && resolvePackageTarget(masterTarget, "ppt/slideLayouts");
    const masterPart = masterPath && zip.file(masterPath);
    if (!masterPart) continue;
    let masterXml = await masterPart.async("string");
    const colorMap = masterModel.colorMap ?? {};
    masterXml = masterXml.replace(/<p:clrMap\b([^>]*?)(\s*\/?>)/, (_tag, rawAttributes, close) => {
      let attributes = rawAttributes;
      for (const [key, value] of Object.entries(colorMap)) {
        const matcher = new RegExp(`\\s${key}="[^"]*"`);
        attributes = matcher.test(attributes) ? attributes.replace(matcher, ` ${key}="${xmlEscape(value)}"`) : `${attributes} ${key}="${xmlEscape(value)}"`;
      }
      return `<p:clrMap${attributes}${close}`;
    });
    if (masterXml !== await masterPart.async("string")) {
      zip.file(masterPath, masterXml);
      changed = true;
    }
    patchedMasterParts.add(masterModel.id);
  }
  return changed ? zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }) : bytes;
}

function resolvePackageTarget(target, base) {
  const parts = target.startsWith("/") ? [] : base.split("/");
  for (const part of target.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}
