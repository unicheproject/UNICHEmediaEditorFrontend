// Formats seconds as mm:ss.mmm (minutes keep counting past 59).
export function formatTime(value: number) {
  if (!Number.isFinite(value) || value < 0) {
    return "00:00.000";
  }
  const totalMs = Math.round(value * 1000);
  const minutes = Math.floor(totalMs / 60000);
  const seconds = Math.floor((totalMs % 60000) / 1000);
  const milliseconds = totalMs % 1000;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(
    milliseconds,
  ).padStart(3, "0")}`;
}

// Parses a typed time into seconds. Accepts plain seconds ("75.5"),
// mm:ss(.mmm) ("1:15.5") and hh:mm:ss(.mmm) ("0:01:15.5"); a comma works as
// the decimal separator too. Returns null for anything else.
export function parseTime(text: string): number | null {
  const parts = text.trim().replace(",", ".").split(":");
  if (parts.length > 3 || parts.some((part) => !/^\d*\.?\d*$/.test(part) || part === "" || part === ".")) {
    return null;
  }
  // Only the last part (seconds) may carry a fraction.
  if (parts.slice(0, -1).some((part) => part.includes("."))) {
    return null;
  }
  return parts.reduce((total, part) => total * 60 + Number(part), 0);
}
