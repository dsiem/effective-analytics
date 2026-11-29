export const formatInteger = (value: number) =>
  new Intl.NumberFormat("en-US").format(Math.round(value));
export const formatCompactNumber = (value: number) =>
  new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
