export const numericPattern =
  /^[\t\n\v\f\r ]*(?:[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|NaN|[+-]?Inf(?:inity)?)[\t\n\v\f\r ]*$/i;

type Decimal = { sign: string; digits: string; power: bigint };
function normalize(
  value: string,
): Decimal | "0" | "NaN" | "Infinity" | "-Infinity" {
  const text = value.trim().toLowerCase();
  if (text === "nan") return "NaN";
  if (/^[+-]?inf(?:inity)?$/.test(text))
    return text.startsWith("-") ? "-Infinity" : "Infinity";
  const [mantissa = "", exponent = "0"] = text.split("e");
  const fraction = mantissa.indexOf(".");
  const digits = mantissa.replace(/^[+-]/, "").replace(".", "");
  const significant = digits.replace(/^0+/, "");
  if (significant === "") return "0";
  let end = significant.length;
  while (significant[end - 1] === "0") end--;
  const scale = fraction < 0 ? 0 : mantissa.length - fraction - 1;
  const trailing = significant.length - end;
  const power = BigInt(exponent) - BigInt(scale) + BigInt(trailing);
  return {
    sign: text.startsWith("-") ? "-" : "",
    digits: significant.slice(0, end),
    power,
  };
}

const scientific = ({ sign, digits, power }: Decimal) =>
  `${sign}${digits}e${power}`;

export function numericKey(value: string): string {
  const normalized = normalize(value);
  return typeof normalized === "string" ? normalized : scientific(normalized);
}

/** Render an exact physical decimal without a floating-point conversion. */
export function atScale(value: string, precision: number, scale: number) {
  if (!numericPattern.test(value)) return undefined;
  const n = normalize(value);
  let units = "0";
  let sign = "";
  if (typeof n === "string") {
    if (n !== "0") return undefined;
  } else {
    const zeros = Number(n.power) + scale;
    if (zeros < 0 || n.digits.length + zeros > precision) return undefined;
    units = n.digits + "0".repeat(zeros);
    sign = n.sign;
  }
  if (scale === 0) return sign + units;
  const digits = units.padStart(scale + 1, "0");
  return sign + digits.slice(0, -scale) + "." + digits.slice(-scale);
}

function fixedDecimal(precision: number, scale: number) {
  return { precision, scale, sqlType: `DECIMAL(${precision},${scale})` };
}

export const fixedDecimals = {
  duckdb: fixedDecimal(28, 9),
  spark: fixedDecimal(38, 18),
};

// Both engines round excess scale on CAST. Check the coefficient after
// normalization so encoding preserves both the value and its fixture keys.
export function encodeFixedDecimal(
  value: string,
  dialect: "duckdb" | "spark",
): string | undefined {
  const normalized = normalize(value);
  if (typeof normalized === "string")
    return normalized === "0" ? "0" : undefined;
  const { sign, digits } = normalized;
  const power = Number(normalized.power);
  const point = digits.length + power;
  const { precision, scale } = fixedDecimals[dialect];
  if (power < -scale || point > precision - scale) return undefined;
  if (dialect === "spark") return scientific(normalized);

  // DuckDB can overflow on a scientific mantissa before applying its exponent.
  if (point <= 0) return sign + "0." + "0".repeat(-point) + digits;
  if (power >= 0) return sign + digits + "0".repeat(power);
  return sign + digits.slice(0, point) + "." + digits.slice(point);
}
