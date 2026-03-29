import { DateTime } from 'luxon';

export const IST_ZONE = 'Asia/Kolkata';
export const SGT_ZONE = 'Asia/Singapore';

export function nowUtc() {
  return DateTime.utc();
}

export function todayInZone(zone) {
  return nowUtc().setZone(zone).toISODate();
}

export function getLockDateTimeForDate(dateIso, lockTime, zone = IST_ZONE) {
  const [hour, minute] = lockTime.split(':').map(Number);
  return DateTime.fromISO(dateIso, { zone }).set({
    hour,
    minute,
    second: 0,
    millisecond: 0,
  });
}

export function isPastLock(dateIso, lockTime, zone = IST_ZONE) {
  return nowUtc() >= getLockDateTimeForDate(dateIso, lockTime, zone).toUTC();
}

export function formatInZone(isoString, zone, format = "dd LLL yyyy, hh:mm a ZZZZ") {
  return DateTime.fromISO(isoString, { zone: 'utc' }).setZone(zone).toFormat(format);
}

export function getYesterdayInZone(zone = SGT_ZONE) {
  return nowUtc().setZone(zone).minus({ days: 1 }).toISODate();
}

export function toUtcIso(dateTime) {
  return dateTime.toUTC().toISO();
}
