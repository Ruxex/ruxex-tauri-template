// Stable public entry point; implementation modules depend directly on their collaborators.
export { fr, fixed } from "./presentation/values.mjs";
export { Presentation } from "./presentation/model.mjs";
export { exportPresentationPptxBytes, exportPresentationPptx } from "./presentation/pptx.mjs";
