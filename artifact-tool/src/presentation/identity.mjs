import { randomUUID } from "node:crypto";

export function newPresentationId(prefix) {
  return `${prefix}/${randomUUID().replaceAll("-", "").slice(0, 12)}`;
}

export function registerElement(slide, element, prefix, id) {
  Object.defineProperty(element, "id", {
    value: id ?? newPresentationId(prefix),
    enumerable: false,
  });
  slide.objects.push(element);
  return element;
}
