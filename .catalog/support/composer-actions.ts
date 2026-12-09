import type { ComposerActions } from "@/components/feature/conversation/useComposerActions";

export const catalogComposerActions: ComposerActions = {
  isPending: false,
  error: null,
  archive: async () => undefined,
  compact: async () => undefined,
  interrupt: async () => undefined,
  submit: async () => undefined,
  updateSettings: async () => undefined,
};
