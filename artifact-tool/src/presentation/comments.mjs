import { ArtifactToolError } from "../a1-range.mjs";
import { ElementHandle, ShapeHandle } from "./elements.mjs";
import { newPresentationId } from "./identity.mjs";
import { TableHandle } from "./tables.mjs";

function normalizeCommentPerson(person = {}) {
  if (!person || typeof person !== "object" || Array.isArray(person) || typeof person.displayName !== "string" || !person.displayName.trim()) {
    throw new ArtifactToolError("invalid_comment_author", "comment author requires a displayName");
  }
  return {
    id: typeof person.id === "string" && person.id ? person.id : newPresentationId("person"),
    displayName: person.displayName,
    ...(typeof person.initials === "string" ? { initials: person.initials } : {}),
    ...(typeof person.email === "string" ? { email: person.email } : {}),
    ...(typeof person.avatarUrl === "string" ? { avatarUrl: person.avatarUrl } : {}),
    ...(typeof person.userId === "string" ? { userId: person.userId } : {}),
    ...(typeof person.providerId === "string" ? { providerId: person.providerId } : {}),
  };
}

class CommentReplyHandle {
  constructor(thread, model) { this.thread = thread; this.model = model; }
  get id() { return this.model.id; }
  get body() { return this.model.body; }
  get author() { return structuredClone(this.model.author); }
  get createdAt() { return this.model.createdAt; }
  get reactions() { return structuredClone(this.model.reactions); }
  toggleReaction(reactionText) {
    if (typeof reactionText !== "string" || !reactionText.trim()) throw new ArtifactToolError("invalid_comment_reaction", "reaction must be non-empty text");
    const author = this.thread.presentation.comments.self ?? this.model.author;
    const existing = this.model.reactions.find((item) => item.emoji === reactionText);
    if (!existing) this.model.reactions.push({ emoji: reactionText, people: [structuredClone(author)] });
    else {
      const index = existing.people.findIndex((person) => person.id === author.id);
      if (index < 0) existing.people.push(structuredClone(author));
      else existing.people.splice(index, 1);
      if (existing.people.length === 0) this.model.reactions.splice(this.model.reactions.indexOf(existing), 1);
    }
    return this;
  }
}

export class CommentThreadHandle {
  constructor(presentation, model) { this.presentation = presentation; this.model = model; }
  get id() { return this.model.id; }
  get body() { return this.model.body; }
  get author() { return structuredClone(this.model.author); }
  get createdAt() { return this.model.createdAt; }
  get updatedAt() { return this.model.updatedAt; }
  get target() { return structuredClone(this.model.target); }
  get position() { return this.model.position ? { ...this.model.position } : undefined; }
  get resolved() { return Boolean(this.model.resolved); }
  get replies() { return this.model.replies.map((reply) => new CommentReplyHandle(this, reply)); }
  addReply(bodyText, options = {}) {
    if (typeof bodyText !== "string" || !bodyText.trim()) throw new ArtifactToolError("invalid_comment", "comment reply must be non-empty text");
    const author = options.author ? resolveCommentAuthor(options.author) : this.presentation.comments.self ?? this.model.author;
    const reply = { id: newPresentationId("reply"), body: bodyText, author: structuredClone(author), createdAt: options.createdAt ?? new Date().toISOString(), reactions: [] };
    this.model.replies.push(reply);
    this.model.updatedAt = reply.createdAt;
    return new CommentReplyHandle(this, reply);
  }
  resolve(author) {
    this.model.resolved = true;
    this.model.resolvedBy = author ? resolveCommentAuthor(author) : structuredClone(this.presentation.comments.self ?? this.model.author);
    this.model.updatedAt = new Date().toISOString();
    return this;
  }
  reopen(author) {
    this.model.resolved = false;
    delete this.model.resolvedBy;
    this.model.updatedAt = new Date().toISOString();
    if (author) this.model.updatedBy = resolveCommentAuthor(author);
    return this;
  }
}

function resolveCommentAuthor(author) {
  if (typeof author === "string") return { id: author, displayName: author };
  if (author && typeof author === "object" && typeof author.id === "string" && author.displayName === undefined) return { id: author.id, displayName: author.id };
  return normalizeCommentPerson(author);
}

export class PresentationComments {
  constructor(presentation) { this.presentation = presentation; this.self = undefined; }
  setSelf(person) {
    this.self = normalizeCommentPerson(person);
    return structuredClone(this.self);
  }
  addThread(target, bodyText, options = {}) {
    if (typeof bodyText !== "string" || !bodyText.trim()) throw new ArtifactToolError("invalid_comment", "comment body must be non-empty text");
    if (!target || typeof target !== "object" || Array.isArray(target)) throw new ArtifactToolError("invalid_comment_target", "comment target must identify a slide, element, textRange, or textMatch");
    let resolvedTarget;
    let position = options.position;
    const slideTarget = target.slide;
    if (slideTarget) {
      const slide = typeof slideTarget === "string" ? this.presentation.slides.items.find((item) => item.id === slideTarget) : slideTarget;
      if (!slide || !this.presentation.slides.items.includes(slide)) throw new ArtifactToolError("invalid_comment_target", "comment slide target must belong to this presentation");
      resolvedTarget = { type: "slide", slideId: slide.id };
    } else {
      let element;
      let textRange;
      if (target.element) element = typeof target.element === "string" ? findElement(this.presentation, target.element) : target.element;
      else if (target.textRange) { textRange = target.textRange; element = { model: textRange.model }; }
      else if (target.textMatch) {
        const candidate = target.textMatch;
        element = typeof candidate.element === "string" ? findElement(this.presentation, candidate.element) : candidate.element;
        const query = candidate.query;
        if (typeof query !== "string" || !query) throw new ArtifactToolError("invalid_comment_target", "textMatch requires non-empty query text");
        const text = String(element?.model?.text ?? "");
        const occurrence = candidate.occurrence ?? 0;
        if (!Number.isInteger(occurrence) || occurrence < 0) throw new ArtifactToolError("invalid_comment_target", "textMatch occurrence must be a non-negative integer");
        let start = -1;
        let cursor = 0;
        for (let index = 0; index <= occurrence; index += 1) {
          start = text.indexOf(query, cursor);
          if (start < 0) break;
          cursor = start + query.length;
        }
        if (start < 0) throw new ArtifactToolError("invalid_comment_target", "textMatch query was not found on the target shape");
        textRange = { model: element.model, start, end: start + query.length };
      }
      if (!element?.model || !this.presentation.slides.items.some((slide) => slide.objects.includes(element.model))) throw new ArtifactToolError("invalid_comment_target", "comment element target must belong to this presentation");
      const slide = this.presentation.slides.items.find((item) => item.objects.includes(element.model));
      if (textRange) {
        if (textRange.model !== element.model || !Number.isInteger(textRange.start) || !Number.isInteger(textRange.end) || textRange.start < 0 || textRange.end < textRange.start || textRange.end > String(element.model.text ?? "").length) throw new ArtifactToolError("invalid_comment_target", "textRange must refer to text on its target element");
        resolvedTarget = { type: "textRange", slideId: slide.id, elementId: element.model.id, start: textRange.start, end: textRange.end };
      } else resolvedTarget = { type: "element", slideId: slide.id, elementId: element.model.id };
    }
    if (position !== undefined && (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y) || ![undefined, "px", "emu"].includes(position.unit))) throw new ArtifactToolError("invalid_comment_position", "comment position requires finite x and y and px or emu units");
    const author = options.author ? resolveCommentAuthor(options.author) : this.self ?? { id: "local-user", displayName: "Local user" };
    const createdAt = options.createdAt ?? new Date().toISOString();
    if (typeof createdAt !== "string" || Number.isNaN(Date.parse(createdAt))) throw new ArtifactToolError("invalid_comment_date", "comment createdAt must be an ISO date string");
    const model = { id: newPresentationId("thread"), body: bodyText, author: structuredClone(author), createdAt, target: resolvedTarget, ...(position ? { position: { ...position } } : {}), replies: [], reactions: [], resolved: false, updatedAt: createdAt };
    this.presentation._commentThreads.push(model);
    return new CommentThreadHandle(this.presentation, model);
  }
  getItem(id) {
    const model = this.presentation._commentThreads.find((item) => item.id === id);
    if (!model) throw new ArtifactToolError("invalid_presentation_id", `unknown comment thread: ${id}`);
    return new CommentThreadHandle(this.presentation, model);
  }
  get items() { return this.presentation._commentThreads.map((thread) => new CommentThreadHandle(this.presentation, thread)); }
}

function findElement(presentation, id) {
  const slide = presentation.slides.items.find((item) => item.objects.some((object) => object.id === id));
  const model = slide?.objects.find((object) => object.id === id);
  if (!model) return undefined;
  if (model.kind === "text" || model.kind === "shape") return new ShapeHandle(slide, model);
  if (model.kind === "table") return new TableHandle(slide, model);
  return new ElementHandle(slide, model);
}
