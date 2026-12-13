'use strict';

const { z } = require('zod');

const DEFAULT_TIMEZONE = 'Asia/Kolkata';
const MAX_WINDOW_DURATION_MS = 30 * 24 * 60 * 60 * 1000;
const LOCAL_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;
const OFFSET_DATE_TIME = /(?:Z|[+-]\d{2}:\d{2})$/i;

function assertTimezone(timezone) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(0);
  } catch {
    throw new Error('timezone must be a valid IANA timezone');
  }
}

function getTimezoneOffsetMs(timestamp, timezone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(timestamp));
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return Date.UTC(
    Number(values.year),
    Number(values.month) - 1,
    Number(values.day),
    Number(values.hour),
    Number(values.minute),
    Number(values.second),
  ) - Math.floor(timestamp / 1000) * 1000;
}

function toDateTime(value, timezone) {
  if (typeof value !== 'string') throw new Error('startAt and endAt must be ISO-8601 datetimes');
  if (OFFSET_DATE_TIME.test(value)) {
    const instant = new Date(value);
    if (Number.isNaN(instant.getTime())) throw new Error('startAt and endAt must be valid datetimes');
    return instant;
  }

  const match = LOCAL_DATE_TIME.exec(value);
  if (!match) throw new Error('Datetime must include an offset or use local ISO-8601 format');
  const [, year, month, day, hour, minute, second = '0', fraction = '0'] = match;
  const milliseconds = Number(fraction.padEnd(3, '0'));
  const localAsUtc = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
    milliseconds,
  );
  const validationDate = new Date(localAsUtc);
  if (
    validationDate.getUTCFullYear() !== Number(year)
    || validationDate.getUTCMonth() !== Number(month) - 1
    || validationDate.getUTCDate() !== Number(day)
    || validationDate.getUTCHours() !== Number(hour)
    || validationDate.getUTCMinutes() !== Number(minute)
    || validationDate.getUTCSeconds() !== Number(second)
  ) {
    throw new Error('Datetime must be a valid calendar date and time');
  }
  let timestamp = localAsUtc;
  for (let attempt = 0; attempt < 3; attempt++) {
    timestamp = localAsUtc - getTimezoneOffsetMs(timestamp, timezone);
  }
  const resolved = new Date(timestamp);
  const resolvedParts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(resolved);
  const resolvedValues = Object.fromEntries(resolvedParts.map(({ type, value: part }) => [type, part]));
  if (
    Number(resolvedValues.year) !== Number(year)
    || Number(resolvedValues.month) !== Number(month)
    || Number(resolvedValues.day) !== Number(day)
    || Number(resolvedValues.hour) !== Number(hour)
    || Number(resolvedValues.minute) !== Number(minute)
    || Number(resolvedValues.second) !== Number(second)
  ) {
    throw new Error('Datetime does not exist in the selected timezone');
  }
  return resolved;
}

const createMaintenanceWindowSchema = z.object({
  startAt: z.string().min(1),
  endAt: z.string().min(1),
  timezone: z.string().trim().min(1).max(64).default(DEFAULT_TIMEZONE),
  reason: z.string().trim().max(500).nullable().optional(),
}).strict().superRefine((data, context) => {
  try {
    assertTimezone(data.timezone);
    const startAt = toDateTime(data.startAt, data.timezone);
    const endAt = toDateTime(data.endAt, data.timezone);
    if (endAt.getTime() <= startAt.getTime()) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'endAt must be after startAt',
        path: ['endAt'],
      });
    } else if (endAt.getTime() - startAt.getTime() > MAX_WINDOW_DURATION_MS) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Maintenance windows cannot exceed 30 days',
        path: ['endAt'],
      });
    }
  } catch (error) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: error.message,
      path: ['startAt', 'endAt', 'timezone'],
    });
  }
});

function validateMaintenanceWindow(input) {
  const data = createMaintenanceWindowSchema.parse(input);
  assertTimezone(data.timezone);
  return {
    startAt: toDateTime(data.startAt, data.timezone),
    endAt: toDateTime(data.endAt, data.timezone),
    timezone: data.timezone,
    reason: data.reason ?? null,
  };
}

function isMaintenanceActive(window, timestamp = new Date()) {
  const time = new Date(timestamp).getTime();
  return new Date(window.startAt).getTime() <= time
    && time < new Date(window.endAt).getTime();
}

function windowsOverlap(first, second) {
  return new Date(first.startAt).getTime() < new Date(second.endAt).getTime()
    && new Date(first.endAt).getTime() > new Date(second.startAt).getTime();
}

function mergeTimeRanges(windows, from = -Infinity, to = Infinity) {
  const ranges = windows
    .map((window) => ({
      start: Math.max(from, new Date(window.startAt).getTime()),
      end: Math.min(to, new Date(window.endAt).getTime()),
    }))
    .filter((range) => range.end > range.start)
    .sort((left, right) => left.start - right.start);
  const merged = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) {
      last.end = Math.max(last.end, range.end);
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

function maintenanceSecondsBetween(from, to, windows = []) {
  const fromMs = new Date(from).getTime();
  const toMs = new Date(to).getTime();
  if (toMs <= fromMs) return 0;
  return Math.round(mergeTimeRanges(windows, fromMs, toMs)
    .reduce((total, range) => total + range.end - range.start, 0) / 1000);
}

function isTimestampInMaintenance(timestamp, windows = []) {
  if (timestamp == null) return false;
  return windows.some((window) => isMaintenanceActive(window, timestamp));
}

function findOverlappingMaintenanceWindow(db, targetField, targetId, window) {
  return db.maintenanceWindow.findFirst({
    where: {
      [targetField]: targetId,
      startAt: { lt: window.endAt },
      endAt: { gt: window.startAt },
    },
  });
}

module.exports = {
  DEFAULT_TIMEZONE,
  MAX_WINDOW_DURATION_MS,
  createMaintenanceWindowSchema,
  validateMaintenanceWindow,
  isMaintenanceActive,
  isTimestampInMaintenance,
  windowsOverlap,
  mergeTimeRanges,
  maintenanceSecondsBetween,
  findOverlappingMaintenanceWindow,
};
