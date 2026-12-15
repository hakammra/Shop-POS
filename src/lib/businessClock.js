export const BUSINESS_TIME_ZONE = 'Asia/Colombo';
const BUSINESS_OFFSET = '+05:30';

// Advance a server sample with the browser's monotonic timer, never its wall
// clock. Changing Windows date/time after synchronization cannot change bills.
export function createBusinessClock(monotonicNow = () => performance.now()) {
  let anchor = null;
  return {
    isReady: () => anchor !== null,
    synchronize(serverTime, startedAt = monotonicNow(), receivedAt = monotonicNow()) {
      const timestamp = Date.parse(serverTime);
      if (!Number.isFinite(timestamp) || !Number.isFinite(startedAt) || !Number.isFinite(receivedAt) || receivedAt < startedAt) {
        throw new Error('The shop server returned an invalid time.');
      }
      anchor = { timestamp: timestamp + (receivedAt - startedAt) / 2, receivedAt };
    },
    now() {
      if (!anchor) throw new Error('Shop time has not been checked yet.');
      return new Date(anchor.timestamp + Math.max(0, monotonicNow() - anchor.receivedAt));
    }
  };
}

export const businessClock = createBusinessClock();
export const businessNow = () => businessClock.now();

export function businessDateInput(value = businessNow()) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en', { timeZone: BUSINESS_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const part = (type) => parts.find((item) => item.type === type).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export const todayInputDate = () => businessDateInput(businessNow());

// A calendar-only Date for existing month/day arithmetic. Its explicit fields
// come from Sri Lanka's date, regardless of the computer's clock or timezone.
export function businessCalendarDate() {
  const [year, month, day] = todayInputDate().split('-').map(Number);
  return new Date(year, month - 1, day, 12);
}

export function localCalendarInput(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function businessDayStart(date) {
  return new Date(`${date}T00:00:00${BUSINESS_OFFSET}`);
}

export function nextBusinessDayStart(date) {
  const calendar = new Date(`${date}T12:00:00Z`);
  calendar.setUTCDate(calendar.getUTCDate() + 1);
  return businessDayStart(calendar.toISOString().slice(0, 10));
}
