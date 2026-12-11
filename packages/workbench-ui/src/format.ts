const precise = new Intl.NumberFormat("en-US", {
  maximumSignificantDigits: 15,
});
export const formatReading = (value: number) => precise.format(value);

export const formatInteger = (value: number) =>
  new Intl.NumberFormat("en-US").format(Math.round(value));
const compact = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});
export const formatCompactNumber = (value: number) => compact.format(value);
