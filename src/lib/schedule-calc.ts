import { addDays, format, startOfWeek } from 'date-fns';
import { PrepDateMode, ScheduleItem, SigningDateMode } from '../types';

export interface ClassSessionSlot {
  className: string;
  item: ScheduleItem;
  date: Date;
  isoDate: string;
  dateStr: string;
  dayLabel: string;
  tkbLabel: string;
  ppctNum: number;
  weekDelta: number;
  weekNum: number;
  rawSlotIdx: number;
  slotInWeek: number;
}

export interface NextSlotRef {
  isoDate: string;
  date: Date;
  weekDelta: number;
  weekNum: number;
  rawSlotIdx: number;
  slotInWeek: number;
  item: ScheduleItem;
}

export interface ClassScheduleResult {
  className: string;
  sessions: ClassSessionSlot[];
  sessionsPerWeek: number;
  displayDates: string;
  weeksInvolved: number[];
  nextSlot: NextSlotRef | null;
  remainingInLastWeek: number;
  lastWeekNumber: number;
}

export interface ComputedFileSchedule {
  classes: ClassScheduleResult[];
  allWeeksInvolved: number[];
  weekRangeLabel: string;
  weekRangeFileLabel: string;
  periodRangeLabel: string;
  periodRangeFileLabel: string;
  earliestTeachingDate: Date | null;
  latestTeachingDate: Date | null;
  firstTeachingWeekMonday: Date;
  skippedHolidays: string[];
  hasSchedule: boolean;
}

export interface ScheduleFileInput {
  id: string;
  file?: File;
  weekNumber: string;
  periodNumber: string;
  lessonCount: string;
  weekOffset: string;
  classOffsets: Record<string, number>;
  signingDateMode?: SigningDateMode;
  customSigningDate?: string;
  prepDate?: string;
  weekStartDate?: string;
}

export type TimingWarningType = 'prep_after_sign' | 'sign_after_teach' | 'prep_after_teach';

export interface TimingWarning {
  type: TimingWarningType;
  message: string;
  suggestedPrepDate?: Date;
}

export interface ResolvedFileTiming {
  baseWeekStart: Date;
  filePrepDate: Date;
  isCustomPrepDate: boolean;
  signingDate: Date | null;
  signingDateFormatted: string;
  effectiveSigningMode: SigningDateMode;
  warnings: TimingWarning[];
}

const DAY_LABELS: Record<number, string> = {
  0: 'Chủ nhật',
  1: 'Thứ 2',
  2: 'Thứ 3',
  3: 'Thứ 4',
  4: 'Thứ 5',
  5: 'Thứ 6',
  6: 'Thứ 7',
};

export function normalizeSubjectName(str?: string): string {
  if (!str) return '';
  let s = str.toLowerCase().trim();
  s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  s = s.replace(/đ/g, 'd');
  s = s.replace(/[^a-z0-9]/g, '');
  return s;
}

function isMathDai(norm: string): boolean {
  return /daiso|toandai|toands/.test(norm) || /^(?:toan)?(?:dai|ds)\d*$/.test(norm);
}

function isMathHinh(norm: string): boolean {
  return /hinhhoc|toanhinh|toanhh/.test(norm) || /^(?:toan)?(?:hinh|hh)\d*$/.test(norm);
}

function isKhtnLy(norm: string): boolean {
  return /vatly|vatli|khtnly|khtnli/.test(norm) || /^(?:khtn)?(?:ly|li)\d*$/.test(norm);
}

function isKhtnHoa(norm: string): boolean {
  return /hoahoc|khtnhoa/.test(norm) || /^(?:khtn)?hoa\d*$/.test(norm);
}

function isKhtnSinh(norm: string): boolean {
  return /sinhhoc|khtnsinh/.test(norm) || /^(?:khtn)?sinh\d*$/.test(norm);
}

function isSuOnly(norm: string): boolean {
  return (/lichsu/.test(norm) || /^su\d*$/.test(norm)) && !/diali|dialy|dia/.test(norm);
}

function isDiaOnly(norm: string): boolean {
  return (/diali|dialy/.test(norm) || /^dia\d*$/.test(norm)) && !/lichsu|sudia|diasu/.test(norm) && !/^su/.test(norm);
}

function matchesAliasToken(norm: string, alias: string): boolean {
  if (norm === alias) return true;
  if (new RegExp(`^${alias}\\d*$`).test(norm)) return true;
  if (alias.length >= 5 && norm.startsWith(alias)) return true;
  return false;
}

/**
 * So khớp môn học giữa TKB và giáo án:
 * - Phân tách rạch ròi phân môn (Đại số vs Hình học; Lý vs Hóa vs Sinh; Sử vs Địa)
 * - Tránh khớp nhầm chuỗi ngắn (VD: "hoa" trong "hoatdongtrainghiem", "ly" trong "dialy")
 * - Giữ tương thích khớp môn cha <-> phân môn (VD: "Toán" <-> "Đại số" khi tra người ký)
 */
export function isSubjectMatching(subA?: string, subB?: string): boolean {
  if (!subA || !subB) return false;
  const aRaw = subA.trim().toLowerCase();
  const bRaw = subB.trim().toLowerCase();
  if (aRaw === bRaw) return true;

  const a = normalizeSubjectName(subA);
  const b = normalizeSubjectName(subB);
  if (!a || !b) return false;
  if (a === b) return true;

  // Chặn xung đột phân môn Toán (Đại số <-> Hình học)
  if ((isMathDai(a) && isMathHinh(b)) || (isMathHinh(a) && isMathDai(b))) {
    return false;
  }

  // Chặn xung đột phân môn KHTN (Lý <-> Hóa <-> Sinh)
  const khtnA = isKhtnLy(a) ? 'ly' : isKhtnHoa(a) ? 'hoa' : isKhtnSinh(a) ? 'sinh' : null;
  const khtnB = isKhtnLy(b) ? 'ly' : isKhtnHoa(b) ? 'hoa' : isKhtnSinh(b) ? 'sinh' : null;
  if (khtnA && khtnB && khtnA !== khtnB) {
    return false;
  }

  // Chặn xung đột Lịch sử <-> Địa lí và Lý <-> Địa lí
  if ((isSuOnly(a) && isDiaOnly(b)) || (isDiaOnly(a) && isSuOnly(b))) {
    return false;
  }
  if ((isKhtnLy(a) && isDiaOnly(b)) || (isDiaOnly(a) && isKhtnLy(b))) {
    return false;
  }

  // Trùng chuỗi dài (tránh token ngắn < 4 ký tự khớp bừa bên trong từ khác)
  if (Math.min(a.length, b.length) >= 4 && (a.includes(b) || b.includes(a))) {
    return true;
  }

  const aliasGroups: string[][] = [
    ['hdtn', 'tnhn', 'trainghiem', 'hoatdongtrainghiem', 'hoatdongtrainghiemhuongnghiep', 'trainghiemhuongnghiep', 'shdc', 'shl'],
    ['toan', 'toanhoc', 'daiso', 'hinhhoc', 'dai', 'hinh', 'ds', 'hh', 'toandai', 'toanhinh', 'toands', 'toanhh'],
    ['khtn', 'khoahoctunhien', 'vatly', 'vatli', 'hoahoc', 'sinhhoc', 'ly', 'li', 'hoa', 'sinh', 'khtnly', 'khtnhoa', 'khtnsinh'],
    ['tin', 'tinhoc'],
    ['van', 'nguvan'],
    ['anh', 'tienganh', 'ngoainngu', 'tiengnuocngoai', 'nn'],
    ['gdcd', 'congdan', 'giaoduccongdan'],
    ['gddp', 'giaoducdiaphuong'],
    ['cn', 'congnghe'],
    ['su', 'lichsu', 'sudia', 'lichsuvadiali', 'lichsudiali'],
    ['dia', 'dialy', 'diali', 'sudia', 'lichsuvadiali', 'lichsudiali'],
    ['td', 'theduc', 'giaoducthechat', 'gdtc', 'thechat'],
    ['nhac', 'amnhac'],
    ['mt', 'mythuat'],
    ['khxh', 'khoahocxahoi'],
  ];

  for (const group of aliasGroups) {
    const aInGroup = group.some(alias => matchesAliasToken(a, alias));
    const bInGroup = group.some(alias => matchesAliasToken(b, alias));
    if (aInGroup && bInGroup) return true;
  }

  return false;
}

export const isSubjectMatch = isSubjectMatching;

export function parseWeekOffset(val: string | number | undefined, defaultVal = 0): number {
  if (val === undefined || val === null || val === '') return defaultVal;
  const num = typeof val === 'number' ? val : parseInt(val, 10);
  return isNaN(num) ? defaultVal : num;
}

export function toIsoDate(d: Date): string {
  return format(d, 'yyyy-MM-dd');
}

export function parseIsoDate(iso?: string): Date | null {
  if (!iso) return null;
  const parts = iso.trim().split('-');
  if (parts.length === 3) {
    const y = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    const day = parseInt(parts[2], 10);
    if (!isNaN(y) && !isNaN(m) && !isNaN(day)) {
      const d = new Date(y, m - 1, day);
      if (!isNaN(d.getTime())) return d;
    }
  }
  const fallback = new Date(iso);
  return isNaN(fallback.getTime()) ? null : fallback;
}

export function getPeriodSortWeight(period?: string): number {
  if (!period) return 999;
  const match = period.match(/\d+/);
  const num = match ? parseInt(match[0], 10) : 0;
  const lower = period.toLowerCase();
  const isAfternoon = /\(\s*c\s*\)|chi[eề]u|\bc\b/i.test(lower);
  if (isAfternoon) {
    return num <= 5 ? 50 + num : 45 + num;
  }
  if (num >= 6) {
    return 45 + num;
  }
  return num > 0 ? num : 999;
}

export function formatTkbPeriod(period?: string): string {
  if (!period) return '';
  const cleaned = period.replace(/^(?:ti[eế]t|t)\s*\.?\s*/i, '').trim();
  return cleaned || period.trim();
}

export function sortScheduleItems(items: ScheduleItem[]): ScheduleItem[] {
  return [...items].sort((a, b) => {
    const dayA = a.dayOfWeek === 0 ? 7 : a.dayOfWeek;
    const dayB = b.dayOfWeek === 0 ? 7 : b.dayOfWeek;
    if (dayA !== dayB) return dayA - dayB;
    return getPeriodSortWeight(a.period) - getPeriodSortWeight(b.period);
  });
}

export function parseLessonMetaFromFilename(filename: string): {
  weekNumber?: string;
  periodNumber?: string;
  lessonCount?: string;
} {
  const baseName = filename.replace(/\.docx$/i, '');
  const ascii = baseName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd');
  const result: { weekNumber?: string; periodNumber?: string; lessonCount?: string } = {};

  const matchWeek = ascii.match(/(?:tuan|\bw)\s*[-_:.]?\s*(\d{1,2})\b/i);
  if (matchWeek) {
    result.weekNumber = matchWeek[1];
  }

  const matchRange = ascii.match(/(?:tiet)\s*[-_:.]?\s*(\d{1,3})\s*(?:[-–,~+]|den)\s*(\d{1,3})\b/i);
  if (matchRange) {
    const startP = parseInt(matchRange[1], 10);
    const endP = parseInt(matchRange[2], 10);
    result.periodNumber = matchRange[1];
    if (endP >= startP && endP - startP + 1 <= 15) {
      result.lessonCount = String(endP - startP + 1);
    }
  } else {
    const matchSinglePeriod = ascii.match(/(?:tiet)\s*[-_:.]?\s*(\d{1,3})\b/i);
    if (matchSinglePeriod) {
      result.periodNumber = matchSinglePeriod[1];
    }
  }

  if (!result.lessonCount) {
    const matchCount = ascii.match(/(?:^|[\s_\-(])(\d{1,2})\s*(?:tiet|t)(?=$|[\s_\-).])/i);
    if (matchCount) {
      const cnt = parseInt(matchCount[1], 10);
      if (cnt >= 1 && cnt <= 15) {
        result.lessonCount = String(cnt);
      }
    }
  }

  return result;
}

export function formatWeekRangeLabel(weeks: number[], forFilename = false): string {
  if (weeks.length === 0) return '';
  const sorted = [...weeks].sort((a, b) => a - b);
  if (sorted.length === 1) return String(sorted[0]);
  if (forFilename) {
    return `${sorted[0]}-${sorted[sorted.length - 1]}`;
  }
  const isContiguous = sorted.every((w, i) => i === 0 || w === sorted[i - 1] + 1);
  if (isContiguous && sorted.length > 2) {
    return `${sorted[0]} - ${sorted[sorted.length - 1]}`;
  }
  return sorted.join(', ');
}

export function getEffectiveWeekStartDate(
  baseTeachingWeekStart: Date,
  file?: Partial<ScheduleFileInput> | null,
  fallbackIndex = 0
): Date {
  const base = startOfWeek(baseTeachingWeekStart, { weekStartsOn: 1 });
  if (file?.weekStartDate) {
    const parsed = parseIsoDate(file.weekStartDate);
    if (parsed) return startOfWeek(parsed, { weekStartsOn: 1 });
  }
  const offset = parseWeekOffset(file?.weekOffset, fallbackIndex);
  return addDays(base, offset * 7);
}

export interface ComputeFileScheduleParams {
  baseWeekStart: Date;
  baseWeekNumber: number;
  basePPCT: number;
  lessonCount: number;
  schedule: ScheduleItem[];
  subject: string;
  selectedClasses?: string[];
  classOffsets?: Record<string, number>;
  excludedDates?: string[];
}

/**
 * Single Source of Truth cho toàn bộ tính toán lịch dạy (Preview + Word + Multi-file chain).
 */
export function computeFileSchedule(params: ComputeFileScheduleParams): ComputedFileSchedule {
  const {
    baseWeekStart,
    baseWeekNumber,
    basePPCT,
    lessonCount,
    schedule,
    subject,
    selectedClasses,
    classOffsets = {},
    excludedDates = [],
  } = params;

  const weekStartMonday = startOfWeek(baseWeekStart, { weekStartsOn: 1 });
  const safeCount = Math.max(1, lessonCount || 1);
  const excludedSet = new Set(excludedDates);
  const periodRangeLabel = safeCount > 1 ? `${basePPCT} - ${basePPCT + safeCount - 1}` : String(basePPCT);
  const periodRangeFileLabel = safeCount > 1 ? `${basePPCT}-${basePPCT + safeCount - 1}` : String(basePPCT);

  let activeSchedule = schedule ? schedule.filter(s => isSubjectMatching(s.subject, subject)) : [];
  if (activeSchedule.length === 0 && schedule && schedule.length > 0) {
    activeSchedule = schedule;
  }

  let targetClasses: string[];
  if (selectedClasses && selectedClasses.length > 0) {
    const availableClassNames = new Set(activeSchedule.map(s => s.className));
    const matchedSelected = selectedClasses.filter(c => availableClassNames.has(c));
    targetClasses = matchedSelected.length > 0 ? matchedSelected : selectedClasses;
  } else {
    targetClasses = Array.from(new Set(activeSchedule.map(s => s.className))).sort((a, b) => a.localeCompare(b));
  }

  if (!activeSchedule.length) {
    return {
      classes: [],
      allWeeksInvolved: [baseWeekNumber],
      weekRangeLabel: String(baseWeekNumber),
      weekRangeFileLabel: String(baseWeekNumber),
      periodRangeLabel,
      periodRangeFileLabel,
      earliestTeachingDate: null,
      latestTeachingDate: null,
      firstTeachingWeekMonday: weekStartMonday,
      skippedHolidays: [],
      hasSchedule: false,
    };
  }

  const classResults: ClassScheduleResult[] = [];
  const skippedHolidaysSet = new Set<string>();
  const globalWeeksSet = new Set<number>();
  let earliestTeachingDate: Date | null = null;
  let latestTeachingDate: Date | null = null;

  for (const className of targetClasses) {
    const classItems = sortScheduleItems(activeSchedule.filter(s => s.className === className));
    const n = classItems.length;
    if (n === 0) continue;

    const startSessionIndex = Math.max(1, classOffsets[className] || 1);
    const needed = (startSessionIndex - 1) + safeCount + 1;
    const maxRawSlots = Math.max(needed * 4, n * 60);

    interface RawValidSlot {
      item: ScheduleItem;
      date: Date;
      isoDate: string;
      weekDelta: number;
      weekNum: number;
      rawSlotIdx: number;
      slotInWeek: number;
    }

    const validSlots: RawValidSlot[] = [];
    const candidateSkips: { isoDate: string; validCountAtPoint: number }[] = [];

    for (let rawIdx = 0; rawIdx < maxRawSlots && validSlots.length < needed; rawIdx++) {
      const weekDelta = Math.floor(rawIdx / n);
      const slotInWeekIdx = rawIdx % n;
      const item = classItems[slotInWeekIdx];
      const daysToAdd = item.dayOfWeek === 0 ? 6 : item.dayOfWeek - 1;
      const slotDate = addDays(weekStartMonday, weekDelta * 7 + daysToAdd);
      const isoDate = toIsoDate(slotDate);

      if (excludedSet.has(isoDate)) {
        candidateSkips.push({ isoDate, validCountAtPoint: validSlots.length });
        continue;
      }

      validSlots.push({
        item,
        date: slotDate,
        isoDate,
        weekDelta,
        weekNum: baseWeekNumber + weekDelta,
        rawSlotIdx: rawIdx,
        slotInWeek: slotInWeekIdx + 1,
      });
    }

    const startSlice = startSessionIndex - 1;
    const selectedRaw = validSlots.slice(startSlice, startSlice + safeCount);
    const nextRaw = validSlots[startSlice + safeCount] || null;

    // Ghi nhận ngày nghỉ nằm trong khoảng từ slot đầu tiên đến slot cuối cùng được chọn (hoặc ngay đầu tuần)
    if (selectedRaw.length > 0) {
      const firstValidIdx = startSlice;
      const lastValidIdx = startSlice + selectedRaw.length;
      for (const sk of candidateSkips) {
        if (sk.validCountAtPoint >= firstValidIdx && sk.validCountAtPoint < lastValidIdx) {
          skippedHolidaysSet.add(sk.isoDate);
        }
      }
    }

    const sessions: ClassSessionSlot[] = selectedRaw.map((slot, idx) => {
      if (!earliestTeachingDate || slot.date < earliestTeachingDate) {
        earliestTeachingDate = slot.date;
      }
      if (!latestTeachingDate || slot.date > latestTeachingDate) {
        latestTeachingDate = slot.date;
      }
      globalWeeksSet.add(slot.weekNum);
      return {
        className,
        item: slot.item,
        date: slot.date,
        isoDate: slot.isoDate,
        dateStr: format(slot.date, 'dd/MM/yyyy'),
        dayLabel: DAY_LABELS[slot.item.dayOfWeek] || '',
        tkbLabel: formatTkbPeriod(slot.item.period),
        ppctNum: basePPCT + idx,
        weekDelta: slot.weekDelta,
        weekNum: slot.weekNum,
        rawSlotIdx: slot.rawSlotIdx,
        slotInWeek: slot.slotInWeek,
      };
    });

    const dateToPeriods: Record<string, string[]> = {};
    sessions.forEach(s => {
      if (!dateToPeriods[s.dateStr]) dateToPeriods[s.dateStr] = [];
      if (s.item.period) dateToPeriods[s.dateStr].push(s.item.period);
    });

    const displayDates = Object.entries(dateToPeriods)
      .map(([dateStr, periods]) => (periods.length > 1 ? `${dateStr} (${periods.join(', ')})` : dateStr))
      .join(', ') || 'N/A';

    const weeksInvolved = Array.from(new Set(sessions.map(s => s.weekNum))).sort((a, b) => a - b);

    // Đếm số tiết còn dư trong tuần cuối của giáo án này (cho phép giáo án kế tiếp nối vào)
    let remainingInLastWeek = 0;
    let lastWeekNumber = baseWeekNumber;
    if (sessions.length > 0) {
      const lastSession = sessions[sessions.length - 1];
      lastWeekNumber = lastSession.weekNum;
      const lastWeekStartRaw = lastSession.weekDelta * n;
      const lastWeekEndRaw = (lastSession.weekDelta + 1) * n;
      for (let r = lastSession.rawSlotIdx + 1; r < lastWeekEndRaw; r++) {
        const item = classItems[r % n];
        const daysToAdd = item.dayOfWeek === 0 ? 6 : item.dayOfWeek - 1;
        const d = addDays(weekStartMonday, lastSession.weekDelta * 7 + daysToAdd);
        if (!excludedSet.has(toIsoDate(d))) {
          remainingInLastWeek++;
        }
      }
    }

    const nextSlot: NextSlotRef | null = nextRaw
      ? {
          isoDate: nextRaw.isoDate,
          date: nextRaw.date,
          weekDelta: nextRaw.weekDelta,
          weekNum: nextRaw.weekNum,
          rawSlotIdx: nextRaw.rawSlotIdx,
          slotInWeek: nextRaw.slotInWeek,
          item: nextRaw.item,
        }
      : null;

    classResults.push({
      className,
      sessions,
      sessionsPerWeek: n,
      displayDates,
      weeksInvolved,
      nextSlot,
      remainingInLastWeek,
      lastWeekNumber,
    });
  }

  const allWeeksInvolved =
    globalWeeksSet.size > 0 ? Array.from(globalWeeksSet).sort((a, b) => a - b) : [baseWeekNumber];

  const firstTeachingWeekMonday = earliestTeachingDate
    ? startOfWeek(earliestTeachingDate, { weekStartsOn: 1 })
    : weekStartMonday;

  return {
    classes: classResults,
    allWeeksInvolved,
    weekRangeLabel: formatWeekRangeLabel(allWeeksInvolved, false) || String(baseWeekNumber),
    weekRangeFileLabel: formatWeekRangeLabel(allWeeksInvolved, true) || String(baseWeekNumber),
    periodRangeLabel,
    periodRangeFileLabel,
    earliestTeachingDate,
    latestTeachingDate,
    firstTeachingWeekMonday,
    skippedHolidays: Array.from(skippedHolidaysSet).sort(),
    hasSchedule: classResults.length > 0,
  };
}

/**
 * Tính chính xác 1-based startSessionIndex cho một lớp khi mốc tuần mới là newBaseWeekStart
 * và cần bắt đầu đúng tại targetRawSlotIdx (tính theo gốc oldBaseWeekStart).
 */
function countValidOffsetInNewBase(
  classItems: ScheduleItem[],
  newBaseWeekStart: Date,
  targetNewRawSlotIdx: number,
  excludedSet: Set<string>
): number {
  const n = classItems.length;
  if (n === 0 || targetNewRawSlotIdx <= 0) return 1;
  let validCount = 0;
  for (let r = 0; r <= targetNewRawSlotIdx; r++) {
    const weekDelta = Math.floor(r / n);
    const item = classItems[r % n];
    const daysToAdd = item.dayOfWeek === 0 ? 6 : item.dayOfWeek - 1;
    const slotDate = addDays(newBaseWeekStart, weekDelta * 7 + daysToAdd);
    if (!excludedSet.has(toIsoDate(slotDate))) {
      validCount++;
    }
  }
  return Math.max(1, validCount);
}

export interface NextFileChainParams {
  weekNumber: string;
  periodNumber: string;
  weekOffset: string;
  classOffsets: Record<string, number>;
}

/**
 * Tự động tính thông số nối tiếp chính xác cho giáo án kế tiếp từ giáo án trước đó:
 * - Giữ tuần có tiết dư (VD Đại 2t/tuần, GA1 3t tràn sang Tuần 3 → GA2 bắt đầu ở Tuần 3, tiết 2 của tuần)
 * - Không ép minNextWeekDelta >= 1 (hai bài ngắn có thể nằm trong cùng 1 tuần)
 * - Bảo toàn độ lệch giữa nhiều lớp khác nhau
 */
export function computeNextFileParams(
  prevFile: ScheduleFileInput,
  baseTeachingWeekStart: Date,
  schedule: ScheduleItem[],
  subject: string,
  selectedClasses: string[],
  excludedDates: string[] = []
): NextFileChainParams {
  const prevWeek = parseInt(prevFile.weekNumber, 10) || 0;
  const prevPeriod = parseInt(prevFile.periodNumber, 10) || 0;
  const prevCount = Math.max(1, parseInt(prevFile.lessonCount, 10) || 1);
  const prevWeekOffset = parseWeekOffset(prevFile.weekOffset, 0);

  const nextPeriod = prevPeriod > 0 ? String(prevPeriod + prevCount) : '';
  const prevBaseWeekStart = getEffectiveWeekStartDate(baseTeachingWeekStart, prevFile, prevWeekOffset);

  const computed = computeFileSchedule({
    baseWeekStart: prevBaseWeekStart,
    baseWeekNumber: prevWeek || 1,
    basePPCT: prevPeriod || 1,
    lessonCount: prevCount,
    schedule,
    subject,
    selectedClasses,
    classOffsets: prevFile.classOffsets,
    excludedDates,
  });

  const classesWithNext = computed.classes.filter(c => c.nextSlot !== null);
  if (!computed.hasSchedule || classesWithNext.length === 0) {
    const nextOffsets: Record<string, number> = {};
    selectedClasses.forEach(cls => {
      nextOffsets[cls] = 1;
    });
    return {
      weekNumber: prevWeek > 0 ? String(prevWeek + 1) : '',
      periodNumber: nextPeriod,
      weekOffset: String(prevWeekOffset + 1),
      classOffsets: nextOffsets,
    };
  }

  const minNextWeekDelta = Math.min(...classesWithNext.map(c => c.nextSlot!.weekDelta));
  const nextWeekOffsetNum = prevWeekOffset + minNextWeekDelta;
  const nextWeekNum = prevWeek > 0 ? String(prevWeek + minNextWeekDelta) : '';
  const nextBaseWeekStart = addDays(prevBaseWeekStart, minNextWeekDelta * 7);

  let activeSchedule = schedule.filter(s => isSubjectMatching(s.subject, subject));
  if (activeSchedule.length === 0) activeSchedule = schedule;
  const excludedSet = new Set(excludedDates);

  const nextClassOffsets: Record<string, number> = {};
  for (const cls of computed.classes) {
    if (!cls.nextSlot) {
      nextClassOffsets[cls.className] = 1;
      continue;
    }
    const classItems = sortScheduleItems(activeSchedule.filter(s => s.className === cls.className));
    const targetNewRaw = cls.nextSlot.rawSlotIdx - minNextWeekDelta * cls.sessionsPerWeek;
    nextClassOffsets[cls.className] = countValidOffsetInNewBase(
      classItems,
      nextBaseWeekStart,
      targetNewRaw,
      excludedSet
    );
  }

  return {
    weekNumber: nextWeekNum,
    periodNumber: nextPeriod,
    weekOffset: String(nextWeekOffsetNum),
    classOffsets: nextClassOffsets,
  };
}

/**
 * Re-chain domino toàn bộ danh sách file từ `startIndex + 1` trở đi.
 * Bảo toàn id, file, lessonCount, prepDate riêng, signingDateMode riêng của từng file.
 */
export function rechainFileList<T extends ScheduleFileInput>(
  files: T[],
  startIndex: number,
  baseTeachingWeekStart: Date,
  schedule: ScheduleItem[],
  subject: string,
  selectedClasses: string[],
  excludedDates: string[] = []
): T[] {
  if (files.length <= 1 || startIndex < 0 || startIndex >= files.length - 1) {
    return files;
  }
  const result = [...files];
  for (let i = startIndex + 1; i < result.length; i++) {
    const prev = result[i - 1];
    const chained = computeNextFileParams(
      prev,
      baseTeachingWeekStart,
      schedule,
      subject,
      selectedClasses,
      excludedDates
    );
    result[i] = {
      ...result[i],
      weekNumber: chained.weekNumber,
      periodNumber: chained.periodNumber,
      weekOffset: chained.weekOffset,
      classOffsets: chained.classOffsets,
    };
  }
  return result;
}

export interface ResolveFileTimingParams {
  file: ScheduleFileInput;
  fileIndex: number;
  file0WeekOffset: number;
  globalPrepDate: Date;
  prepDateMode: PrepDateMode;
  baseTeachingWeekStart: Date;
  computed: ComputedFileSchedule;
  globalSigningMode: SigningDateMode;
  globalCustomSigningDate?: string;
  year?: string;
}

export function resolveFileTiming(params: ResolveFileTimingParams): ResolvedFileTiming {
  const {
    file,
    fileIndex,
    file0WeekOffset,
    globalPrepDate,
    prepDateMode,
    baseTeachingWeekStart,
    computed,
    globalSigningMode,
    globalCustomSigningDate,
    year = '2026',
  } = params;

  const baseWeekStart = getEffectiveWeekStartDate(baseTeachingWeekStart, file, fileIndex);
  const manualPrep = parseIsoDate(file.prepDate);
  let filePrepDate: Date;
  let isCustomPrepDate = false;

  if (manualPrep) {
    filePrepDate = manualPrep;
    isCustomPrepDate = true;
  } else if (prepDateMode === 'per_week') {
    const weeksDiff = Math.round(
      (computed.firstTeachingWeekMonday.getTime() - startOfWeek(baseTeachingWeekStart, { weekStartsOn: 1 }).getTime()) /
        (7 * 24 * 60 * 60 * 1000)
    );
    filePrepDate = addDays(globalPrepDate, weeksDiff * 7);
  } else {
    filePrepDate = globalPrepDate;
  }

  const effectiveSigningMode: SigningDateMode = file.signingDateMode || globalSigningMode || 'auto';
  let signingDate: Date | null = null;
  let signingDateFormatted = `ngày ...... tháng ...... năm ${year}`;

  if (effectiveSigningMode === 'custom') {
    const explicit = parseIsoDate(file.customSigningDate);
    if (explicit) {
      signingDate = explicit;
    } else {
      const globalCustom = parseIsoDate(globalCustomSigningDate);
      if (globalCustom) {
        const curOffset = parseWeekOffset(file.weekOffset, fileIndex);
        const weekDiff = curOffset - file0WeekOffset;
        signingDate = addDays(globalCustom, weekDiff * 7);
      }
    }
  } else if (effectiveSigningMode === 'auto_prep_sat') {
    const prepWeekMonday = startOfWeek(filePrepDate, { weekStartsOn: 1 });
    signingDate = addDays(prepWeekMonday, 5);
  } else if (effectiveSigningMode === 'auto') {
    signingDate = addDays(computed.firstTeachingWeekMonday, -2);
  }

  if (signingDate) {
    signingDateFormatted = `ngày ${format(signingDate, 'dd')} tháng ${format(signingDate, 'MM')} năm ${format(signingDate, 'yyyy')}`;
  }

  const warnings: TimingWarning[] = [];
  const prepIso = toIsoDate(filePrepDate);

  if (signingDate) {
    const signIso = toIsoDate(signingDate);
    if (prepIso > signIso) {
      warnings.push({
        type: 'prep_after_sign',
        message: `Ngày soạn (${format(filePrepDate, 'dd/MM')}) đang muộn hơn ngày ký Thứ 7 (${format(signingDate, 'dd/MM')}).`,
        suggestedPrepDate: signingDate,
      });
    }
    if (computed.earliestTeachingDate && signIso > toIsoDate(computed.earliestTeachingDate)) {
      warnings.push({
        type: 'sign_after_teach',
        message: `Ngày ký (${format(signingDate, 'dd/MM')}) đang muộn hơn ngày dạy đầu tiên (${format(computed.earliestTeachingDate, 'dd/MM')}).`,
      });
    }
  }

  if (computed.earliestTeachingDate && prepIso > toIsoDate(computed.earliestTeachingDate)) {
    warnings.push({
      type: 'prep_after_teach',
      message: `Ngày soạn (${format(filePrepDate, 'dd/MM')}) đang muộn hơn ngày dạy đầu tiên (${format(computed.earliestTeachingDate, 'dd/MM')}).`,
    });
  }

  return {
    baseWeekStart,
    filePrepDate,
    isCustomPrepDate,
    signingDate,
    signingDateFormatted,
    effectiveSigningMode,
    warnings,
  };
}

export interface ClassDropdownSession {
  index: number;
  dayLabel: string;
  dateStr: string;
  shortDate: string;
  period?: string;
  tkbLabel: string;
  weekNum: number;
}

export function getClassDropdownSessions(params: {
  className: string;
  baseWeekStart: Date;
  baseWeekNumber: number;
  lessonCount: number;
  schedule: ScheduleItem[];
  subject: string;
  excludedDates?: string[];
}): ClassDropdownSession[] {
  const { className, baseWeekStart, baseWeekNumber, lessonCount, schedule, subject, excludedDates = [] } = params;
  const weekStartMonday = startOfWeek(baseWeekStart, { weekStartsOn: 1 });
  const excludedSet = new Set(excludedDates);

  let activeSchedule = schedule.filter(s => isSubjectMatching(s.subject, subject));
  if (activeSchedule.length === 0) activeSchedule = schedule;
  const classItems = sortScheduleItems(activeSchedule.filter(s => s.className === className));
  const n = classItems.length;
  if (n === 0) return [];

  const weeksToScan = Math.max(6, Math.ceil((lessonCount + 4) / n) + 3);
  const maxRaw = weeksToScan * n;
  const results: ClassDropdownSession[] = [];

  for (let rawIdx = 0; rawIdx < maxRaw; rawIdx++) {
    const weekDelta = Math.floor(rawIdx / n);
    const item = classItems[rawIdx % n];
    const daysToAdd = item.dayOfWeek === 0 ? 6 : item.dayOfWeek - 1;
    const slotDate = addDays(weekStartMonday, weekDelta * 7 + daysToAdd);
    const iso = toIsoDate(slotDate);
    if (excludedSet.has(iso)) continue;

    results.push({
      index: results.length + 1,
      dayLabel: DAY_LABELS[item.dayOfWeek] || '',
      dateStr: format(slotDate, 'dd/MM/yyyy'),
      shortDate: format(slotDate, 'dd/MM'),
      period: item.period,
      tkbLabel: formatTkbPeriod(item.period),
      weekNum: baseWeekNumber + weekDelta,
    });
  }

  return results;
}
