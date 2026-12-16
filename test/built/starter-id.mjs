// Deterministic warehouse UUIDs shared by the fixture and its assertions.
export const statementId = (sequence) =>
  "019450e7-1234-7000-8000-" + String(sequence).padStart(12, "0");
