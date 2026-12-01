const MAX_PREVIEW_CHARS = 300;
const HEAD_CHARS = 150;
const TAIL_CHARS = 149;

export type BoundedToolOutput = {
  head: string;
  tail: string;
  truncated: boolean;
};

export function appendToolOutput(current: BoundedToolOutput | undefined, delta: string): BoundedToolOutput {
  const state = current ?? { head: "", tail: "", truncated: false };
  let head = state.head;
  let tail = Array.from(state.tail);
  let truncated = state.truncated;

  for (const character of Array.from(delta)) {
    if (!truncated && Array.from(head).length < HEAD_CHARS) {
      head += character;
      continue;
    }

    tail.push(character);
    const currentLength = Array.from(head).length + tail.length;
    if (currentLength > MAX_PREVIEW_CHARS) {
      truncated = true;
    }
    const tailLimit = truncated ? TAIL_CHARS : HEAD_CHARS;
    if (tail.length > tailLimit) {
      tail = tail.slice(-tailLimit);
    }
  }

  return { head, tail: tail.join(""), truncated };
}

export function renderToolOutput(state: BoundedToolOutput): string {
  return state.truncated ? `${state.head}…${state.tail}` : `${state.head}${state.tail}`;
}
