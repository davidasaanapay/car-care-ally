import { fromZonedTime, formatInTimeZone } from "date-fns-tz";

export function wallTimeToIso(value: string, timezone: string) {
  const date = fromZonedTime(value, timezone);
  if (Number.isNaN(date.getTime()) || formatInTimeZone(date, timezone, "yyyy-MM-dd'T'HH:mm") !== value.slice(0, 16)) {
    throw new Error("That local time does not exist in the selected timezone. Please choose another time.");
  }
  return date.toISOString();
}

const usDateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "2-digit",
  day: "2-digit",
  year: "numeric",
});

const usDateTimeFormatter = new Intl.DateTimeFormat("en-US", {
  month: "2-digit",
  day: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

export function formatDateUS(value?: string | Date | null) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return usDateFormatter.format(date);
}

export function formatDateTimeUS(value?: string | Date | null) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return usDateTimeFormatter.format(date);
}

export function formatDateTimeLocalPreview(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return formatDateTimeUS(date);
}