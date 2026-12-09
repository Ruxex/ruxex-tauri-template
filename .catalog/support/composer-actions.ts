import type { ComposerActions } from "@/components/c-pattern/conversation/useComposerActions";

export const catalogComposerActions: ComposerActions = {
  isPending: false,
  error: null,
  archive: async () => undefined,
  compact: async () => undefined,
  interrupt: async () => undefined,
  submit: async () => undefined,
  updateSettings: async () => undefined,
};
