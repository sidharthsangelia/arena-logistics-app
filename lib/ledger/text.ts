/** Plain-text rupees for emails: "Rs 1,23,456", no symbol font needed. */
export function rupeesPlain(n: number): string {
  const sign = n < 0 ? "-" : "";
  return `${sign}Rs ${Math.round(Math.abs(n)).toLocaleString("en-IN")}`;
}
