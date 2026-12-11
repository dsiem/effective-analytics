import type { H } from "./view.js";

export interface FieldFeedback {
  readonly help?: string | undefined;
  readonly error?: string | undefined;
}

export function fieldFeedback<M>(
  h: H<M>,
  id: string,
  { help, error }: FieldFeedback,
) {
  const helpId = id + "-help";
  const errorId = id + "-error";
  return {
    attrs: {
      "aria-describedby":
        [help && helpId, error && errorId].filter(Boolean).join(" ") ||
        undefined,
      "aria-invalid": error ? "true" : undefined,
    } as const,
    content: [
      ...(help ? [h.p.id(helpId).class("wb-field-help").children(help)] : []),
      ...(error
        ? [h.p.id(errorId).class("wb-field-error").children(error)]
        : []),
    ],
  };
}
