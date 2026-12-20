export type WeekStart = 'monday' | 'sunday';

export const TIMELINE_IDS = [
  'thisWeek',
  'lastWeek',
  'thisMonth',
  'lastMonth',
  'thisYear',
  'lastYear',
  'thisQuarter',
  'lastQuarter',
  'thisYearQ1',
  'thisYearQ2',
  'thisYearQ3',
  'thisYearQ4',
  'lastYearQ1',
  'lastYearQ2',
  'lastYearQ3',
  'lastYearQ4',
  'allTime',
] as const;

export type TimelineId = (typeof TIMELINE_IDS)[number];

export const DEFAULT_TIMELINE: TimelineId = 'allTime';

const TIMELINE_LABELS: Record<TimelineId, string> = {
  thisWeek: 'This week',
  lastWeek: 'Last week',
  thisMonth: 'This month',
  lastMonth: 'Last month',
  thisYear: 'This year',
  lastYear: 'Last year',
  thisQuarter: 'This quarter',
  lastQuarter: 'Last quarter',
  thisYearQ1: 'This year, quarter 1',
  thisYearQ2: 'This year, quarter 2',
  thisYearQ3: 'This year, quarter 3',
  thisYearQ4: 'This year, quarter 4',
  lastYearQ1: 'Last year, quarter 1',
  lastYearQ2: 'Last year, quarter 2',
  lastYearQ3: 'Last year, quarter 3',
  lastYearQ4: 'Last year, quarter 4',
  allTime: 'All time',
};

export interface TimelineRange {
  /** Inclusive start; undefined for all time. */
  since?: Date;
  /** Exclusive end; undefined for all time. */
  until?: Date;
}

export function isTimelineId(value: unknown): value is TimelineId {
  return typeof value === 'string' && (TIMELINE_IDS as readonly string[]).includes(value);
}

export function timelineLabel(id: TimelineId): string {
  return TIMELINE_LABELS[id];
}

function startOfWeek(now: Date, weekStart: WeekStart): Date {
  const first = weekStart === 'sunday' ? 0 : 1;
  const offset = (now.getDay() - first + 7) % 7;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
}

/** Months are 0-based; a month outside 0..11 rolls over into the neighbouring year. */
function quarter(year: number, q: number): TimelineRange {
  return { since: new Date(year, q * 3, 1), until: new Date(year, q * 3 + 3, 1) };
}

/** Resolves a preset against `now` in local time. Quarters are calendar quarters (Q1 = January to March). */
export function resolveTimeline(id: TimelineId, now: Date = new Date(), weekStart: WeekStart = 'monday'): TimelineRange {
  const year = now.getFullYear();
  const month = now.getMonth();
  switch (id) {
    case 'thisWeek': {
      const since = startOfWeek(now, weekStart);
      return { since, until: new Date(since.getFullYear(), since.getMonth(), since.getDate() + 7) };
    }
    case 'lastWeek': {
      const until = startOfWeek(now, weekStart);
      return { since: new Date(until.getFullYear(), until.getMonth(), until.getDate() - 7), until };
    }
    case 'thisMonth':
      return { since: new Date(year, month, 1), until: new Date(year, month + 1, 1) };
    case 'lastMonth':
      return { since: new Date(year, month - 1, 1), until: new Date(year, month, 1) };
    case 'thisYear':
      return { since: new Date(year, 0, 1), until: new Date(year + 1, 0, 1) };
    case 'lastYear':
      return { since: new Date(year - 1, 0, 1), until: new Date(year, 0, 1) };
    case 'thisQuarter':
      return quarter(year, Math.floor(month / 3));
    case 'lastQuarter': {
      const q = Math.floor(month / 3) - 1;
      return q < 0 ? quarter(year - 1, 3) : quarter(year, q);
    }
    case 'thisYearQ1':
    case 'thisYearQ2':
    case 'thisYearQ3':
    case 'thisYearQ4':
      return quarter(year, Number(id.slice(-1)) - 1);
    case 'lastYearQ1':
    case 'lastYearQ2':
    case 'lastYearQ3':
    case 'lastYearQ4':
      return quarter(year - 1, Number(id.slice(-1)) - 1);
    case 'allTime':
      return {};
  }
}

const pad = (n: number) => String(n).padStart(2, '0');
const formatDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** e.g. `2026-10-01 to 2026-12-31`, or `all time`. */
export function describeRange(range: TimelineRange): string {
  if (!range.since || !range.until) return 'all time';
  return `${formatDay(range.since)} to ${formatDay(new Date(range.until.getTime() - 1))}`;
}
