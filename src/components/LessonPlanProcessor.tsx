import React, { useState, useEffect, useMemo } from 'react';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { 
  FileUp, FileDown, Calendar as CalendarIcon, Loader2, Info, CheckCircle2, 
  Sparkles, Key, Eye, EyeOff, Terminal, Layout, PenTool, Coffee, Youtube, 
  UserCheck, Columns2, Columns3, TableProperties,
  Files, Plus, Trash2, ArrowUpDown, RefreshCw, Download, FileText,
  ChevronUp, ChevronDown, AlertTriangle, CalendarOff, X, Clock, RotateCcw
} from 'lucide-react';
import { SignatureModal } from './SignatureModal';
import { AppendixManager } from './AppendixManager';
import { CoffeeModal } from './CoffeeModal';
import { SubjectApproversModal } from './SubjectApproversModal';
import { processWordFile, processAndMergeWordFiles, signWordDocument, signAndMergeWordDocuments, ScheduleItem, ProcessingOptions, HeaderFooterSettings } from '@/lib/word-utils';
import {
  computeFileSchedule,
  computeNextFileParams,
  getClassDropdownSessions,
  getEffectiveWeekStartDate,
  isSubjectMatching,
  parseIsoDate,
  parseLessonMetaFromFilename,
  parseWeekOffset,
  rechainFileList,
  resolveFileTiming,
  toIsoDate,
} from '@/lib/schedule-calc';
import { toast } from 'sonner';
import { format, addDays, startOfWeek } from 'date-fns';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { cn } from '@/lib/utils';
import { vi } from 'date-fns/locale';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ClassDelayConfig, ClassDelayMap, SubjectType, GradeType, ReflectionSettings, SubjectApproversMap, NlsColumnMode, SigningDateMode, PrepDateMode } from '@/types';
import { Switch } from '@/components/ui/switch';

const SUBJECTS: SubjectType[] = [
  'Toán', 'Vật lý', 'Hóa học', 'Sinh học', 'Khoa học tự nhiên',
  'Ngữ văn', 'Tiếng Anh', 'Tin học', 'Lịch sử', 'Địa lý', 'GDCD',
  'Công nghệ', 'Âm nhạc', 'Mỹ thuật', 'Thể dục', 'Hoạt động trải nghiệm'
];

const GRADES: GradeType[] = [
  'Lớp 1', 'Lớp 2', 'Lớp 3', 'Lớp 4', 'Lớp 5',
  'Lớp 6', 'Lớp 7', 'Lớp 8', 'Lớp 9',
  'Lớp 10', 'Lớp 11', 'Lớp 12'
];

const DAYS_OF_WEEK = [
  { value: 1, label: 'Thứ 2' },
  { value: 2, label: 'Thứ 3' },
  { value: 4, label: 'Thứ 4' }, // Wait, Thứ 4 should be 3? Let me check ScheduleSettings
  { value: 3, label: 'Thứ 4' },
  { value: 4, label: 'Thứ 5' },
  { value: 5, label: 'Thứ 6' },
  { value: 6, label: 'Thứ 7' },
  { value: 0, label: 'Chủ Nhật' },
];
// Correcting DAYS_OF_WEEK to match ScheduleSettings
const DAYS_OF_WEEK_MAP = [
  { value: 1, label: 'Thứ 2' },
  { value: 2, label: 'Thứ 3' },
  { value: 3, label: 'Thứ 4' },
  { value: 4, label: 'Thứ 5' },
  { value: 5, label: 'Thứ 6' },
  { value: 6, label: 'Thứ 7' },
  { value: 0, label: 'Chủ Nhật' },
];

const DEFAULT_REFLECTION: ReflectionSettings = {
  enabled: true,
  title: 'Rút kinh nghiệm',
  contentLines: 3,
  approverTitle: 'TỔ TRƯỞNG KÝ DUYỆT',
  approverName: '',
  year: '2026',
  autoSigningDate: true,
  showReflection: true,
  showSigningDate: true,
  location: 'Đường Hào',
  teacherName: 'Phạm Đình Quang',
  insertSignature: false,
  signatureSpace: 'spacious',
};

import { extractTextFromDocx } from '@/lib/nls-utils';

export interface LessonPlanFileItem {
  id: string;
  file: File;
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

export function LessonPlanProcessor() {
  const [files, setFiles] = useState<LessonPlanFileItem[]>([]);
  const [activeFileIndex, setActiveFileIndex] = useState<number>(0);
  const [processedResults, setProcessedResults] = useState<{
    files: { name: string; blob: Blob; url: string }[];
    mergedCount?: number;
  } | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [appendix1Text, setAppendix1Text] = useState<string>('');
  const [appendix3Text, setAppendix3Text] = useState<string>('');
  const [weekNumber, setWeekNumber] = useState('');
  const [periodNumber, setPeriodNumber] = useState('');
  const [prepDate, setPrepDate] = useState<Date>(new Date());
  const [teachingWeekStart, setTeachingWeekStart] = useState<Date>(() => {
    return addDays(startOfWeek(new Date(), { weekStartsOn: 1 }), 7);
  });
  const [prepDateMode, setPrepDateMode] = useState<PrepDateMode>(() => {
    const saved = localStorage.getItem('lesson-plan-prep-date-mode');
    return saved === 'per_week' ? 'per_week' : 'same';
  });
  const [excludedDates, setExcludedDates] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('lesson-plan-excluded-dates');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });
  const [previewMode, setPreviewMode] = useState<'single' | 'all'>('single');
  const [selectedSubject, setSelectedSubject] = useState('');
  const [selectedClasses, setSelectedClasses] = useState<string[]>([]);
  const [lessonCount, setLessonCount] = useState('3');
  const [createScheduleTable, setCreateScheduleTable] = useState(true);
  const [weekOffset, setWeekOffset] = useState('0');
  const [enableDelayedClasses, setEnableDelayedClasses] = useState<boolean>(() => {
    return localStorage.getItem('lesson-plan-enable-delayed-classes') === 'true';
  });
  const [classDelays, setClassDelays] = useState<ClassDelayMap>(() => {
    try {
      const saved = localStorage.getItem('lesson-plan-class-delays');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {}
    return {};
  });
  const [showDelayNoteInTable, setShowDelayNoteInTable] = useState<boolean>(() => {
    const saved = localStorage.getItem('lesson-plan-show-delay-note');
    return saved === null ? true : saved === 'true';
  });
  const [makeupPeriodInput, setMakeupPeriodInput] = useState<Record<string, string>>({});
  const [classOffsets, setClassOffsets] = useState<Record<string, number>>(() => {
    if (localStorage.getItem('lesson-plan-enable-delayed-classes') !== 'true') return {};
    try {
      const saved = localStorage.getItem('lesson-plan-class-delays');
      if (saved) {
        const parsed: ClassDelayMap = JSON.parse(saved);
        const seed: Record<string, number> = {};
        Object.entries(parsed).forEach(([cls, cfg]) => {
          if (cfg && cfg.delayPeriods > 0) seed[cls] = 1 + cfg.delayPeriods;
        });
        return seed;
      }
    } catch {}
    return {};
  });
  const effectiveClassDelays = enableDelayedClasses ? classDelays : undefined;
  const [isProcessing, setIsProcessing] = useState(false);
  const [schedule, setSchedule] = useState<ScheduleItem[]>([]);
  const [hfSettings, setHfSettings] = useState<HeaderFooterSettings | null>(null);
  const [reflectionSettings, setReflectionSettings] = useState<ReflectionSettings>(DEFAULT_REFLECTION);

  // NLS State
  const [enableNLS, setEnableNLS] = useState(false);
  const [enableReflection, setEnableReflection] = useState(true);
  const [nlsApiKey, setNlsApiKey] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [nlsGrade, setNlsGrade] = useState<GradeType | ''>('');
  const [aiModel, setAiModel] = useState<string>('gemini-3.6-flash');
  const [nlsColumnMode, setNlsColumnMode] = useState<NlsColumnMode>('col1');
  const addNlsColumn = nlsColumnMode === 'col3';
  const [mergePeriods, setMergePeriods] = useState(false);
  const [logs, setLogs] = useState<string[]>([]);
  const [showSigModal, setShowSigModal] = useState(false);
  const [savedSignatureUrl, setSavedSignatureUrl] = useState('');
  const [showCoffeeModal, setShowCoffeeModal] = useState(false);
  const [showApproverModal, setShowApproverModal] = useState(false);
  const [subjectApprovers, setSubjectApprovers] = useState<SubjectApproversMap>({});

  const updatePrepDateMode = (mode: PrepDateMode) => {
    setPrepDateMode(mode);
    localStorage.setItem('lesson-plan-prep-date-mode', mode);
  };

  const toggleExcludedDate = (date: Date) => {
    const iso = toIsoDate(date);
    setExcludedDates(prev => {
      const next = prev.includes(iso) ? prev.filter(d => d !== iso) : [...prev, iso].sort();
      localStorage.setItem('lesson-plan-excluded-dates', JSON.stringify(next));
      return next;
    });
  };

  const removeExcludedDate = (iso: string) => {
    setExcludedDates(prev => {
      const next = prev.filter(d => d !== iso);
      localStorage.setItem('lesson-plan-excluded-dates', JSON.stringify(next));
      return next;
    });
  };

  const persistClassDelays = (nextDelays: ClassDelayMap) => {
    setClassDelays(nextDelays);
    localStorage.setItem('lesson-plan-class-delays', JSON.stringify(nextDelays));
  };

  const toggleDelayedClassesMode = (enabled: boolean) => {
    setEnableDelayedClasses(enabled);
    localStorage.setItem('lesson-plan-enable-delayed-classes', String(enabled));

    setClassOffsets(prev => {
      const next = { ...prev };
      (Object.entries(classDelays) as [string, ClassDelayConfig][]).forEach(([cls, cfg]) => {
        if ((cfg?.delayPeriods || 0) > 0) {
          next[cls] = enabled ? 1 + cfg.delayPeriods : 1;
        }
      });
      return next;
    });

    if (files.length > 0) {
      setFiles(prev => {
        if (prev.length === 0) return prev;
        const next = [...prev];
        const nextOffsets0 = { ...next[0].classOffsets };
        (Object.entries(classDelays) as [string, ClassDelayConfig][]).forEach(([cls, cfg]) => {
          if ((cfg?.delayPeriods || 0) > 0) {
            nextOffsets0[cls] = enabled ? 1 + cfg.delayPeriods : 1;
          }
        });
        next[0] = { ...next[0], classOffsets: nextOffsets0 };
        if (next.length > 1) {
          return rechainFileList(
            next,
            0,
            teachingWeekStart,
            schedule,
            selectedSubject,
            selectedClasses,
            excludedDates,
            enabled ? classDelays : undefined
          );
        }
        return next;
      });
    }
  };

  const setClassDelayPeriods = (className: string, rawDelay: number) => {
    const delayPeriods = Math.max(0, Math.min(20, rawDelay));
    const cur: ClassDelayConfig = classDelays[className] || { delayPeriods: 0 };
    const nextDelays: ClassDelayMap = {
      ...classDelays,
      [className]: { ...cur, delayPeriods },
    };
    persistClassDelays(nextDelays);

    const newOffset = 1 + delayPeriods;
    setClassOffsets(prev => ({ ...prev, [className]: newOffset }));

    if (files.length > 0) {
      setFiles(prev => {
        const next = [...prev];
        next[0] = {
          ...next[0],
          classOffsets: { ...next[0].classOffsets, [className]: newOffset },
        };
        if (next.length > 1) {
          return rechainFileList(
            next,
            0,
            teachingWeekStart,
            schedule,
            selectedSubject,
            selectedClasses,
            excludedDates,
            enableDelayedClasses ? nextDelays : undefined
          );
        }
        return next;
      });
    }
  };

  const toggleClassExcludedDate = (className: string, date: Date) => {
    const iso = toIsoDate(date);
    const cur: ClassDelayConfig = classDelays[className] || { delayPeriods: 0 };
    const prevList = cur.excludedDates || [];
    const nextList = prevList.includes(iso)
      ? prevList.filter(d => d !== iso)
      : [...prevList, iso].sort();
    const nextDelays: ClassDelayMap = {
      ...classDelays,
      [className]: { ...cur, excludedDates: nextList },
    };
    persistClassDelays(nextDelays);
  };

  const removeClassExcludedDate = (className: string, iso: string) => {
    const cur: ClassDelayConfig = classDelays[className] || { delayPeriods: 0 };
    const nextDelays: ClassDelayMap = {
      ...classDelays,
      [className]: {
        ...cur,
        excludedDates: (cur.excludedDates || []).filter(d => d !== iso),
      },
    };
    persistClassDelays(nextDelays);
  };

  const addClassMakeupSession = (className: string, date: Date, period?: string) => {
    const isoDate = toIsoDate(date);
    const cur: ClassDelayConfig = classDelays[className] || { delayPeriods: 0 };
    const cleanPeriod = period?.trim() || 'Bù';
    const nextMakeups = [...(cur.makeupSessions || []), { isoDate, period: cleanPeriod }].sort((a, b) =>
      a.isoDate.localeCompare(b.isoDate)
    );
    const nextDelays: ClassDelayMap = {
      ...classDelays,
      [className]: { ...cur, makeupSessions: nextMakeups },
    };
    persistClassDelays(nextDelays);
    toast.success(`Đã thêm buổi dạy bù lớp ${className}: ${format(date, 'dd/MM/yyyy')}`);
  };

  const removeClassMakeupSession = (className: string, idx: number) => {
    const cur: ClassDelayConfig = classDelays[className] || { delayPeriods: 0 };
    const nextDelays: ClassDelayMap = {
      ...classDelays,
      [className]: {
        ...cur,
        makeupSessions: (cur.makeupSessions || []).filter((_, i) => i !== idx),
      },
    };
    persistClassDelays(nextDelays);
  };

  const resetAllClassDelays = () => {
    persistClassDelays({});
    const resetOffsets: Record<string, number> = {};
    selectedClasses.forEach(cls => {
      resetOffsets[cls] = 1;
    });
    setClassOffsets(resetOffsets);
    if (files.length > 0) {
      setFiles(prev => {
        const next = [...prev];
        const nextOffsets0 = { ...next[0].classOffsets };
        Object.keys(nextOffsets0).forEach(cls => {
          nextOffsets0[cls] = 1;
        });
        selectedClasses.forEach(cls => {
          nextOffsets0[cls] = 1;
        });
        next[0] = { ...next[0], classOffsets: nextOffsets0 };
        if (next.length > 1) {
          return rechainFileList(
            next,
            0,
            teachingWeekStart,
            schedule,
            selectedSubject,
            selectedClasses,
            excludedDates,
            undefined
          );
        }
        return next;
      });
    }
    toast.info('Đã đặt lại toàn bộ lớp về đúng tiến độ');
  };
  
  const updateReflection = (key: string, value: any) => {
    setReflectionSettings(prev => {
      const next = { ...prev, [key]: value, enabled: true };
      localStorage.setItem('lesson-plan-reflection-settings', JSON.stringify(next));
      return next;
    });
  };

  useEffect(() => {
    const savedSchedule = localStorage.getItem('lesson-plan-schedule');
    if (savedSchedule) {
      try {
        const parsed = JSON.parse(savedSchedule);
        setSchedule(parsed);
        if (parsed.length > 0 && !selectedSubject) {
          setSelectedSubject(parsed[0].subject);
        }
      } catch (e) {
        console.error('Failed to parse schedule', e);
      }
    }

    const savedHF = localStorage.getItem('lesson-plan-hf-settings');
    if (savedHF) {
      try {
        setHfSettings(JSON.parse(savedHF));
      } catch (e) {
        console.error('Failed to parse HF settings', e);
      }
    }

    const savedSig = localStorage.getItem('lesson-plan-signature-image');
    if (savedSig) {
      setSavedSignatureUrl(savedSig);
    }

    const savedApprovers = localStorage.getItem('lesson-plan-subject-approvers');
    if (savedApprovers) {
      try {
        setSubjectApprovers(JSON.parse(savedApprovers));
      } catch (e) {
        console.error('Failed to parse subject approvers', e);
      }
    }

    const savedReflection = localStorage.getItem('lesson-plan-reflection-settings');
    if (savedReflection) {
      try {
        const parsed = JSON.parse(savedReflection);
        // Merge with defaults so new fields are always present
        setReflectionSettings(prev => ({
          ...DEFAULT_REFLECTION,
          ...prev,
          ...parsed,
          enabled: true,
        }));
      } catch (e) {
        console.error('Failed to parse reflection settings', e);
      }
    }

    const savedKey = localStorage.getItem('USER_GEMINI_API_KEY');
    if (savedKey) setNlsApiKey(savedKey);
    
    const savedModel = localStorage.getItem('USER_GEMINI_AI_MODEL');
    if (savedModel) setAiModel(savedModel);

    const savedMode = localStorage.getItem('USER_NLS_COLUMN_MODE');
    if (savedMode === 'col1' || savedMode === 'col2' || savedMode === 'col3') {
      setNlsColumnMode(savedMode as NlsColumnMode);
    } else {
      const savedAddNlsCol = localStorage.getItem('USER_ADD_NLS_COL');
      if (savedAddNlsCol === 'true') {
        setNlsColumnMode('col3');
      } else {
        setNlsColumnMode('col1');
      }
    }
  }, []);

  // Auto sync approver title and name when selectedSubject or subjectApprovers change
  useEffect(() => {
    if (!selectedSubject) return;
    const normSub = selectedSubject.trim().toLowerCase();

    let map = subjectApprovers;
    if (Object.keys(map).length === 0) {
      const saved = localStorage.getItem('lesson-plan-subject-approvers');
      if (saved) {
        try { map = JSON.parse(saved); } catch (e) {}
      }
    }

    const matchedKey = Object.keys(map).find(k => {
      return isSubjectMatching(k, selectedSubject);
    });

    if (matchedKey && map[matchedKey]) {
      const cfg = map[matchedKey];
      setReflectionSettings(prev => {
        if (prev.approverTitle === cfg.approverTitle && prev.approverName === cfg.approverName) {
          return prev;
        }
        const next = {
          ...prev,
          approverTitle: cfg.approverTitle,
          approverName: cfg.approverName || prev.approverName
        };
        localStorage.setItem('lesson-plan-reflection-settings', JSON.stringify(next));
        return next;
      });
    }
  }, [selectedSubject, subjectApprovers]);

  const subjects = useMemo(() => {
    const fromSchedule = Array.from(new Set(schedule.map(s => s.subject)));
    return Array.from(new Set([...fromSchedule, ...SUBJECTS]));
  }, [schedule]);

  const classes = useMemo(() => {
    if (!selectedSubject) return [];
    let allForSubject = Array.from(new Set(schedule
      .filter(s => isSubjectMatching(s.subject, selectedSubject))
      .map(s => s.className)
    ));
    if (allForSubject.length === 0 && schedule.length > 0) {
      // Fallback: nếu tên môn không khớp hoàn toàn, lấy tất cả các lớp trong TKB để GV dễ chọn
      allForSubject = Array.from(new Set(schedule.map(s => s.className)));
    }
    return allForSubject;
  }, [schedule, selectedSubject]);

  useEffect(() => {
    if (classes.length > 0) {
      setSelectedClasses(classes);
    } else {
      setSelectedClasses([]);
    }
  }, [classes]);

  const activeSigningMode: SigningDateMode = (reflectionSettings.signingDateMode || 
    (reflectionSettings.autoSigningDate !== false ? 'auto' : (reflectionSettings.customSigningDate ? 'custom' : 'blank'))) as SigningDateMode;

  useEffect(() => {
    if (files.length <= 1) return;
    setFiles(prev => {
      if (prev.length <= 1) return prev;
      const rechained = rechainFileList(
        prev,
        0,
        teachingWeekStart,
        schedule,
        selectedSubject,
        selectedClasses,
        excludedDates,
        effectiveClassDelays
      );
      const changed = rechained.some((item, idx) => {
        const old = prev[idx];
        return (
          item.weekNumber !== old.weekNumber ||
          item.periodNumber !== old.periodNumber ||
          item.weekOffset !== old.weekOffset ||
          JSON.stringify(item.classOffsets) !== JSON.stringify(old.classOffsets)
        );
      });
      return changed ? rechained : prev;
    });
  }, [selectedSubject, selectedClasses, excludedDates, effectiveClassDelays, teachingWeekStart, schedule]);

  const customSigningDateObj = useMemo(() => {
    if (!reflectionSettings.customSigningDate) return undefined;
    try {
      const parts = reflectionSettings.customSigningDate.split('-');
      if (parts.length === 3) {
        return new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
      }
      return new Date(reflectionSettings.customSigningDate);
    } catch {
      return undefined;
    }
  }, [reflectionSettings.customSigningDate]);

  const activeFile = files[activeFileIndex] || files[0] || null;

  const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  };

  const handlePrepDateChange = (date: Date) => {
    setPrepDate(date);
    // Ngày dạy là tuần kế tiếp của tuần soạn (Thứ 2 tuần sau)
    setTeachingWeekStart(addDays(startOfWeek(date, { weekStartsOn: 1 }), 7));
  };

  const getFileWeekStartDate = (item?: LessonPlanFileItem | null, index = 0): Date => {
    return getEffectiveWeekStartDate(teachingWeekStart, item, index);
  };

  const computedByFile = useMemo(() => {
    return files.map((f, idx) => {
      const baseWeekStart = getEffectiveWeekStartDate(teachingWeekStart, f, idx);
      return computeFileSchedule({
        baseWeekStart,
        baseWeekNumber: parseInt(f.weekNumber, 10) || 1,
        basePPCT: parseInt(f.periodNumber, 10) || 1,
        lessonCount: Math.max(1, parseInt(f.lessonCount, 10) || 1),
        schedule,
        subject: selectedSubject,
        selectedClasses,
        classOffsets: f.classOffsets,
        excludedDates,
        classDelays: effectiveClassDelays,
      });
    });
  }, [files, teachingWeekStart, schedule, selectedSubject, selectedClasses, excludedDates, effectiveClassDelays]);

  const timingByFile = useMemo(() => {
    const file0Offset = files.length > 0 ? parseWeekOffset(files[0].weekOffset, 0) : 0;
    return files.map((f, idx) =>
      resolveFileTiming({
        file: f,
        fileIndex: idx,
        file0WeekOffset: file0Offset,
        globalPrepDate: prepDate,
        prepDateMode,
        baseTeachingWeekStart: teachingWeekStart,
        computed: computedByFile[idx],
        globalSigningMode: activeSigningMode,
        globalCustomSigningDate: reflectionSettings.customSigningDate,
        year: reflectionSettings.year || '2026',
      })
    );
  }, [
    files,
    computedByFile,
    prepDate,
    prepDateMode,
    teachingWeekStart,
    activeSigningMode,
    reflectionSettings.customSigningDate,
    reflectionSettings.year,
  ]);

  const getFilePrepDate = (item?: LessonPlanFileItem | null, idx?: number): Date => {
    const targetIdx = typeof idx === 'number' ? idx : item ? files.findIndex(f => f.id === item.id) : activeFileIndex;
    if (targetIdx >= 0 && timingByFile[targetIdx]) {
      return timingByFile[targetIdx].filePrepDate;
    }
    const manual = parseIsoDate(item?.prepDate);
    return manual || prepDate;
  };

  const getFileSigningDate = (fileItem?: LessonPlanFileItem | null, idx?: number) => {
    const targetIdx = typeof idx === 'number' ? idx : fileItem ? files.findIndex(f => f.id === fileItem.id) : activeFileIndex;
    if (targetIdx >= 0 && timingByFile[targetIdx]) {
      return timingByFile[targetIdx].signingDateFormatted;
    }
    // Fallback khi chưa tải file nào lên
    const fallbackComputed = computeFileSchedule({
      baseWeekStart: teachingWeekStart,
      baseWeekNumber: parseInt(weekNumber, 10) || 1,
      basePPCT: parseInt(periodNumber, 10) || 1,
      lessonCount: Math.max(1, parseInt(lessonCount, 10) || 1),
      schedule,
      subject: selectedSubject,
      selectedClasses,
      classOffsets,
      excludedDates,
      classDelays: effectiveClassDelays,
    });
    return resolveFileTiming({
      file: {
        id: 'preview',
        weekNumber: weekNumber || '1',
        periodNumber: periodNumber || '1',
        lessonCount: lessonCount || '1',
        weekOffset: weekOffset || '0',
        classOffsets,
      },
      fileIndex: 0,
      file0WeekOffset: 0,
      globalPrepDate: prepDate,
      prepDateMode,
      baseTeachingWeekStart: teachingWeekStart,
      computed: fallbackComputed,
      globalSigningMode: activeSigningMode,
      globalCustomSigningDate: reflectionSettings.customSigningDate,
      year: reflectionSettings.year || '2026',
    }).signingDateFormatted;
  };

  const previewSigningDate = useMemo(() => {
    return getFileSigningDate(activeFile, activeFileIndex);
  }, [timingByFile, activeFile, activeFileIndex, teachingWeekStart, prepDate, prepDateMode, activeSigningMode, reflectionSettings.customSigningDate, reflectionSettings.year, selectedSubject, schedule, selectedClasses, weekNumber, periodNumber, lessonCount, weekOffset, classOffsets, excludedDates, effectiveClassDelays]);

  const calculatedDates = useMemo(() => {
    if (!prepDate || !selectedSubject || schedule.length === 0) return [];
    const safeIdx = activeFileIndex < files.length ? activeFileIndex : 0;
    const computed =
      files.length > 0 && computedByFile[safeIdx]
        ? computedByFile[safeIdx]
        : computeFileSchedule({
            baseWeekStart: getEffectiveWeekStartDate(teachingWeekStart, null, 0),
            baseWeekNumber: parseInt(weekNumber, 10) || 1,
            basePPCT: parseInt(periodNumber, 10) || 1,
            lessonCount: Math.max(1, parseInt(lessonCount, 10) || 1),
            schedule,
            subject: selectedSubject,
            selectedClasses,
            classOffsets,
            excludedDates,
            classDelays: effectiveClassDelays,
          });

    return selectedClasses.map(className => {
      const cls = computed.classes.find(c => c.className === className);
      return {
        className,
        date: cls ? cls.displayDates : 'N/A',
        sessions: cls ? cls.sessions : [],
        remainingInLastWeek: cls ? cls.remainingInLastWeek : 0,
        lastWeekNumber: cls ? cls.lastWeekNumber : 0,
        delayedPeriods: cls ? cls.delayedPeriods : 0,
        makeupCount: cls ? cls.makeupCount : 0,
      };
    });
  }, [files.length, activeFileIndex, computedByFile, prepDate, teachingWeekStart, selectedSubject, schedule, selectedClasses, weekNumber, periodNumber, lessonCount, classOffsets, excludedDates, effectiveClassDelays]);

  const handleFilesSelected = (selectedFiles: FileList | File[]) => {
    const docxFiles = Array.from(selectedFiles).filter(f => f.name.toLowerCase().endsWith('.docx'));
    if (docxFiles.length === 0) {
      toast.error('Vui lòng chọn file Word định dạng .docx');
      return;
    }

    const sorted = docxFiles.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

    setFiles(prev => {
      let currentItems = [...prev];

      sorted.forEach(f => {
        const detected = parseLessonMetaFromFilename(f.name);
        if (currentItems.length === 0) {
          const initialOffsets: Record<string, number> = { ...classOffsets };
          if (effectiveClassDelays) {
            (Object.entries(effectiveClassDelays) as [string, ClassDelayConfig][]).forEach(([cls, cfg]) => {
              if ((cfg?.delayPeriods || 0) > 0 && initialOffsets[cls] === undefined) {
                initialOffsets[cls] = 1 + cfg.delayPeriods;
              }
            });
          }
          currentItems.push({
            id: Math.random().toString(36).substring(2, 9),
            file: f,
            weekNumber: weekNumber || detected.weekNumber || '',
            periodNumber: periodNumber || detected.periodNumber || '',
            lessonCount: detected.lessonCount || lessonCount || '3',
            weekOffset: weekOffset || '0',
            classOffsets: initialOffsets,
          });
        } else {
          const lastItem = currentItems[currentItems.length - 1];
          const nextParams = computeNextFileParams(
            lastItem,
            teachingWeekStart,
            schedule,
            selectedSubject,
            selectedClasses,
            excludedDates,
            effectiveClassDelays
          );
          currentItems.push({
            id: Math.random().toString(36).substring(2, 9),
            file: f,
            weekNumber: nextParams.weekNumber,
            periodNumber: nextParams.periodNumber,
            lessonCount: detected.lessonCount || lastItem.lessonCount || '3',
            weekOffset: nextParams.weekOffset,
            classOffsets: nextParams.classOffsets,
            prepDate: prepDateMode === 'same' ? lastItem.prepDate : undefined,
          });
        }
      });

      return currentItems;
    });

    toast.success(`Đã thêm ${sorted.length} file giáo án`);
  };

  const handleFileChangeField = (index: number, field: keyof LessonPlanFileItem, value: any) => {
    setFiles(prev => {
      const updated = [...prev];
      const oldItem = updated[index];
      if (!oldItem) return prev;

      updated[index] = { ...oldItem, [field]: value };

      if (['weekNumber', 'periodNumber', 'lessonCount', 'weekOffset', 'classOffsets'].includes(field) && updated.length > 1) {
        return rechainFileList(
          updated,
          index,
          teachingWeekStart,
          schedule,
          selectedSubject,
          selectedClasses,
          excludedDates,
          effectiveClassDelays
        );
      }

      return updated;
    });
  };

  const rechainFile = (targetIndex: number) => {
    if (targetIndex <= 0 || !files[targetIndex - 1]) return;
    setFiles(prev =>
      rechainFileList(
        prev,
        targetIndex - 1,
        teachingWeekStart,
        schedule,
        selectedSubject,
        selectedClasses,
        excludedDates,
        effectiveClassDelays
      )
    );
    toast.success(`Đã tự động tính lại nối tiếp từ File ${targetIndex}`);
  };

  const moveFile = (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= files.length) return;
    setFiles(prev => {
      const next = [...prev];
      const a = next[index];
      const b = next[targetIdx];
      next[index] = {
        ...a,
        file: b.file,
        lessonCount: b.lessonCount,
        signingDateMode: b.signingDateMode,
        customSigningDate: b.customSigningDate,
        prepDate: b.prepDate,
      };
      next[targetIdx] = {
        ...b,
        file: a.file,
        lessonCount: a.lessonCount,
        signingDateMode: a.signingDateMode,
        customSigningDate: a.customSigningDate,
        prepDate: a.prepDate,
      };
      return rechainFileList(
        next,
        0,
        teachingWeekStart,
        schedule,
        selectedSubject,
        selectedClasses,
        excludedDates,
        effectiveClassDelays
      );
    });
    setActiveFileIndex(targetIdx);
    toast.success(`Đã đổi vị trí File ${index + 1} ↔ File ${targetIdx + 1}`);
  };

  const removeFile = (index: number) => {
    setFiles(prev => {
      const filtered = prev.filter((_, i) => i !== index);
      if (filtered.length <= 1) return filtered;
      const anchorIdx = index === 0 ? 0 : Math.max(0, index - 1);
      return rechainFileList(
        filtered,
        anchorIdx,
        teachingWeekStart,
        schedule,
        selectedSubject,
        selectedClasses,
        excludedDates,
        effectiveClassDelays
      );
    });
    if (activeFileIndex >= index) {
      setActiveFileIndex(Math.max(0, activeFileIndex - 1));
    }
    toast.info('Đã xóa file');
  };

  const getClassSessions = (className: string) => {
    const safeIdx = activeFileIndex < files.length ? activeFileIndex : 0;
    const baseWeekStart = getFileWeekStartDate(activeFile, safeIdx);
    const currentWeekNumBase = parseInt(activeFile ? activeFile.weekNumber : weekNumber, 10) || 1;
    const currentLessonCount = Math.max(1, parseInt(activeFile ? activeFile.lessonCount : lessonCount, 10) || 1);
    return getClassDropdownSessions({
      className,
      baseWeekStart,
      baseWeekNumber: currentWeekNumBase,
      lessonCount: currentLessonCount,
      schedule,
      subject: selectedSubject,
      excludedDates,
      classDelays: effectiveClassDelays,
    });
  };

  const handleOffsetChange = (className: string, offset: number) => {
    const safeIdx = activeFileIndex < files.length ? activeFileIndex : 0;
    if (enableDelayedClasses && (files.length === 0 || safeIdx === 0)) {
      const delayPeriods = Math.max(0, offset - 1);
      const cur = classDelays[className] || { delayPeriods: 0 };
      persistClassDelays({
        ...classDelays,
        [className]: { ...cur, delayPeriods },
      });
    }

    if (files.length > 0) {
      setFiles(prev => {
        const next = [...prev];
        const idx = activeFileIndex < next.length ? activeFileIndex : 0;
        next[idx] = {
          ...next[idx],
          classOffsets: {
            ...next[idx].classOffsets,
            [className]: offset
          }
        };
        if (next.length > 1) {
          return rechainFileList(
            next,
            idx,
            teachingWeekStart,
            schedule,
            selectedSubject,
            selectedClasses,
            excludedDates,
            effectiveClassDelays
          );
        }
        return next;
      });
    } else {
      setClassOffsets(prev => ({
        ...prev,
        [className]: offset
      }));
    }
  };

  const getResolvedCustomSigningDate = (item: LessonPlanFileItem, index: number) => {
    if (item.customSigningDate) return item.customSigningDate;
    if (!reflectionSettings.customSigningDate) return undefined;
    if (index > 0 && files.length > 1) {
      try {
        const file0Offset = parseWeekOffset(files[0]?.weekOffset, 0);
        const curOffset = parseWeekOffset(item.weekOffset, index);
        const diff = curOffset - file0Offset;
        const parsed = parseIsoDate(reflectionSettings.customSigningDate);
        if (parsed) return format(addDays(parsed, diff * 7), 'yyyy-MM-dd');
      } catch {
        return reflectionSettings.customSigningDate;
      }
    }
    return reflectionSettings.customSigningDate;
  };

  const handleProcess = async () => {
    if (files.length === 0) {
      toast.error('Vui lòng tải lên file giáo án');
      return;
    }
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (!f.weekNumber || !f.periodNumber) {
        toast.error(`File ${i + 1} (${f.file.name}) chưa nhập tuần hoặc tiết!`);
        setActiveFileIndex(i);
        return;
      }
    }
    if (!selectedSubject) {
      toast.error('Vui lòng chọn môn học');
      return;
    }

    if (enableNLS) {
      if (!nlsApiKey) {
        toast.error('Vui lòng nhập Gemini API Key');
        return;
      }
      if (!nlsGrade) {
        toast.error('Vui lòng chọn khối lớp cho Năng lực số');
        return;
      }
      localStorage.setItem('USER_GEMINI_API_KEY', nlsApiKey);
    }

    setIsProcessing(true);
    setLogs([
      files.length > 1
        ? `🚀 Bắt đầu xử lý & gộp ${files.length} giáo án thành 1 file Word (ký duyệt 1 lần ở cuối theo File 1)...`
        : `🚀 Bắt đầu xử lý 1 file giáo án...`,
    ]);
    setProcessedResults(null);

    try {
      let filteredSchedule = schedule.filter(s => 
        (selectedClasses.length === 0 || selectedClasses.includes(s.className)) && 
        isSubjectMatching(s.subject, selectedSubject)
      );

      if (filteredSchedule.length === 0 && schedule.length > 0) {
        if (selectedClasses.length > 0) {
          filteredSchedule = schedule.filter(s => selectedClasses.includes(s.className));
          setLogs(prev => [...prev, `ℹ️ Lấy lịch dạy theo các lớp đã chọn (${selectedClasses.join(', ')}) cho môn "${selectedSubject}".`]);
        } else {
          filteredSchedule = schedule;
        }
      }

      let appendixText = '';
      if (enableNLS) {
        if (appendix1Text) appendixText += "--- PHỤ LỤC 1 ---\n" + appendix1Text + "\n\n";
        if (appendix3Text) appendixText += "--- PHỤ LỤC 3 ---\n" + appendix3Text + "\n\n";
      }

      const computedList = files.map((item, i) =>
        computedByFile[i] ||
        computeFileSchedule({
          baseWeekStart: getFileWeekStartDate(item, i),
          baseWeekNumber: parseInt(item.weekNumber, 10) || 1,
          basePPCT: parseInt(item.periodNumber, 10) || 1,
          lessonCount: Math.max(1, parseInt(item.lessonCount, 10) || 1),
          schedule: filteredSchedule,
          subject: selectedSubject,
          selectedClasses,
          classOffsets: item.classOffsets,
          excludedDates,
          classDelays: effectiveClassDelays,
        })
      );

      const timingList = files.map((item, i) =>
        timingByFile[i] ||
        resolveFileTiming({
          file: item,
          fileIndex: i,
          file0WeekOffset: parseWeekOffset(files[0]?.weekOffset, 0),
          globalPrepDate: prepDate,
          prepDateMode,
          baseTeachingWeekStart: teachingWeekStart,
          computed: computedList[i],
          globalSigningMode: activeSigningMode,
          globalCustomSigningDate: reflectionSettings.customSigningDate,
          year: reflectionSettings.year || '2026',
        })
      );

      const file0Timing = timingList[0];
      const file0Reflection: ProcessingOptions['reflection'] = enableReflection
        ? {
            ...reflectionSettings,
            enabled: true,
            signingDateMode: file0Timing.effectiveSigningMode,
            customSigningDate: getResolvedCustomSigningDate(files[0], 0),
            signatureImage: reflectionSettings?.insertSignature && savedSignatureUrl ? savedSignatureUrl : undefined,
            signatureSpace: reflectionSettings.signatureSpace || 'spacious',
          }
        : undefined;

      const mergeInputs: Array<{ file: File; options: ProcessingOptions }> = files.map((item, i) => {
        const computed = computedList[i];
        const timing = timingList[i];
        const itemWeekOffset = parseWeekOffset(item.weekOffset, i);

        setLogs(prev => [
          ...prev,
          `📂 [${i + 1}/${files.length}] Chuẩn bị: ${item.file.name} (Tuần ${computed.weekRangeLabel}, Tiết ${computed.periodRangeLabel})...`,
        ]);

        const options: ProcessingOptions = {
          weekNumber: item.weekNumber,
          periodNumber: item.periodNumber,
          prepDate: timing.filePrepDate,
          weekStartDate: timing.baseWeekStart,
          schedule: filteredSchedule,
          selectedClasses: selectedClasses,
          excludedDates: excludedDates,
          classDelays: effectiveClassDelays,
          showDelayNoteInTable: enableDelayedClasses && showDelayNoteInTable,
          subject: selectedSubject,
          lessonCount: parseInt(item.lessonCount, 10) || 1,
          createScheduleTable: createScheduleTable,
          weekOffset: itemWeekOffset,
          classOffsets: item.classOffsets,
          mergePeriods: mergePeriods,
          headerFooter: i === 0 ? (hfSettings || undefined) : undefined,
          // Khi gộp nhiều giáo án: chỉ truyền reflection của Giáo án số 1 để ký duy nhất 1 lần ở cuối file
          reflection: i === 0 ? file0Reflection : undefined,
          nlsOptions: enableNLS ? {
            apiKey: nlsApiKey,
            subject: selectedSubject as SubjectType,
            grade: nlsGrade as GradeType,
            appendixText: appendixText,
            aiModel: aiModel,
            config: {
              insertObjectives: true,
              insertMaterials: true,
              insertActivities: true,
              appendTable: true
            },
            addNlsColumn: nlsColumnMode === 'col3',
            nlsColumnMode: nlsColumnMode
          } : undefined
        };

        return { file: item.file, options };
      });

      if (files.length === 1) {
        const computed = computedList[0];
        const outputBlob = await processWordFile(mergeInputs[0].file, mergeInputs[0].options, (msg) => {
          setLogs(prev => [...prev, `[File 1] ${msg}`]);
        });
        const weekTag = computed.weekRangeFileLabel || files[0].weekNumber;
        const periodTag = computed.periodRangeFileLabel || files[0].periodNumber;
        const downloadName = `GiaoAn_Tuan${weekTag}_Tiet${periodTag}_${files[0].file.name}`;
        const blobUrl = URL.createObjectURL(outputBlob);

        downloadBlob(outputBlob, downloadName);
        setProcessedResults({
          files: [{ name: downloadName, blob: outputBlob, url: blobUrl }],
          mergedCount: 1,
        });
        toast.success('Đã xử lý và tải xuống thành công file giáo án!');
        setLogs(prev => [...prev, `✓ Đã hoàn tất & tải xuống: ${downloadName}`]);
      } else {
        setLogs(prev => [
          ...prev,
          `📦 Đang gộp ${files.length} giáo án vào 1 file Word (giữ riêng từng lịch dạy, 1 chữ ký cuối theo Giáo án số 1: ${file0Timing.signingDateFormatted})...`,
        ]);

        const outputBlob = await processAndMergeWordFiles(mergeInputs, (msg) => {
          setLogs(prev => [...prev, msg]);
        });

        const allWeeks = computedList
          .flatMap(c => c.classes.flatMap(cls => cls.sessions.map(s => s.weekNum)))
          .filter(n => Number.isFinite(n));
        const firstWeek = allWeeks.length > 0
          ? Math.min(...allWeeks)
          : (parseInt(files[0].weekNumber, 10) || 1);
        const lastWeek = allWeeks.length > 0
          ? Math.max(...allWeeks)
          : (parseInt(files[files.length - 1].weekNumber, 10) || firstWeek);

        const allPeriods = computedList
          .flatMap(c => c.classes.flatMap(cls => cls.sessions.map(s => s.ppctNum)))
          .filter(n => Number.isFinite(n));
        const totalLessonSum = files.reduce((acc, f) => acc + Math.max(1, parseInt(f.lessonCount, 10) || 1), 0);
        const fallbackFirstP = parseInt(files[0].periodNumber, 10) || 1;
        const firstPeriod = allPeriods.length > 0 ? Math.min(...allPeriods) : fallbackFirstP;
        const lastPeriod = allPeriods.length > 0 ? Math.max(...allPeriods) : (fallbackFirstP + totalLessonSum - 1);

        const weekRangeTag = firstWeek === lastWeek ? String(firstWeek) : `${firstWeek}-${lastWeek}`;
        const periodRangeTag = firstPeriod === lastPeriod ? String(firstPeriod) : `${firstPeriod}-${lastPeriod}`;
        const downloadName = `GiaoAn_Gop_Tuan${weekRangeTag}_Tiet${periodRangeTag}_${files.length}GiaoAn.docx`;
        const blobUrl = URL.createObjectURL(outputBlob);

        downloadBlob(outputBlob, downloadName);
        setProcessedResults({
          files: [{ name: downloadName, blob: outputBlob, url: blobUrl }],
          mergedCount: files.length,
        });
        toast.success(`Đã gộp & xử lý thành công ${files.length} giáo án thành 1 file Word!`);
        setLogs(prev => [...prev, `✨ Hoàn tất gộp ${files.length} giáo án → ${downloadName}`]);
      }
    } catch (error) {
      console.error('Processing error:', error);
      const errorMsg = error instanceof Error ? error.message : 'Có lỗi xảy ra khi xử lý file';
      toast.error(errorMsg);
      setLogs(prev => [...prev, `❌ Lỗi: ${errorMsg}`]);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleQuickSign = async () => {
    if (files.length === 0) {
      toast.error('Vui lòng tải lên file giáo án (.docx) cần ký!');
      return;
    }

    if (!savedSignatureUrl) {
      toast.info('Bạn chưa có ảnh chữ ký. Vui lòng tạo hoặc tải lên chữ ký trước!');
      setShowSigModal(true);
      return;
    }

    setIsProcessing(true);
    setLogs([
      files.length > 1
        ? `🖋️ Bắt đầu gộp & ký ${files.length} giáo án thành 1 file Word (ngày ký theo File 1)...`
        : `🖋️ Bắt đầu ký 1 file giáo án...`,
    ]);
    setProcessedResults(null);

    try {
      const item0 = files[0];
      const computed0 = computedByFile[0];
      const timing0 = timingByFile[0];
      const file0PrepDate = timing0 ? timing0.filePrepDate : getFilePrepDate(item0, 0);
      const file0WeekStart = timing0 ? timing0.baseWeekStart : getFileWeekStartDate(item0, 0);
      const earliestTeachingDate0 = computed0?.earliestTeachingDate || file0WeekStart;
      const mode0 = item0.signingDateMode || activeSigningMode;

      const file0SignOptions = {
        teacherName: reflectionSettings.teacherName || 'Phạm Đình Quang',
        location: reflectionSettings.location || 'Đường Hào',
        approverTitle: reflectionSettings.approverTitle || 'TỔ TRƯỞNG KÝ DUYỆT',
        approverName: reflectionSettings.approverName || '',
        signatureImage: savedSignatureUrl,
        showReflection: reflectionSettings.showReflection ?? false,
        reflectionLines: reflectionSettings.contentLines || 3,
        showSigningDate: reflectionSettings.showSigningDate !== false,
        autoSigningDate: mode0 === 'auto',
        signingDateMode: mode0,
        customSigningDate: getResolvedCustomSigningDate(item0, 0),
        prepDate: file0PrepDate,
        earliestTeachingDate: earliestTeachingDate0,
        signatureSpace: reflectionSettings.signatureSpace || 'spacious',
      };

      const outputBlob =
        files.length === 1
          ? await signWordDocument(item0.file, file0SignOptions, (msg) =>
              setLogs(prev => [...prev, `[File 1] ${msg}`])
            )
          : await signAndMergeWordDocuments(
              files.map(f => f.file),
              file0SignOptions,
              (msg) => setLogs(prev => [...prev, msg])
            );

      const downloadName =
        files.length === 1
          ? `[DaKy]_${item0.file.name.replace(/\.docx$/i, '')}.docx`
          : `[DaKy_Gop]_${files.length}GiaoAn.docx`;
      const blobUrl = URL.createObjectURL(outputBlob);

      downloadBlob(outputBlob, downloadName);
      setProcessedResults({
        files: [{ name: downloadName, blob: outputBlob, url: blobUrl }],
        mergedCount: files.length,
      });

      const okMsg =
        files.length === 1
          ? 'Đã ký và tải xuống thành công file giáo án!'
          : `Đã gộp & ký thành công ${files.length} giáo án thành 1 file Word (ký theo File 1)!`;
      toast.success(okMsg);
      setLogs(prev => [...prev, `✨ ${okMsg} → ${downloadName}`]);
    } catch (error) {
      console.error('Quick sign error:', error);
      const errorMsg = error instanceof Error ? error.message : 'Có lỗi xảy ra khi ký file';
      toast.error(errorMsg);
      setLogs(prev => [...prev, `❌ Lỗi ký giáo án: ${errorMsg}`]);
    } finally {
      setIsProcessing(false);
    }
  };


  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-20">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 space-y-6">
          <Card>
            <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <FileUp className="w-5 h-5 text-primary" />
                  Thông tin Giáo án
                </CardTitle>
                <CardDescription className="mt-1">
                  Nhập các thông tin cơ bản để phần mềm tự động điền vào giáo án.
                </CardDescription>
              </div>
              <a
                href="https://youtu.be/hr-jLaG35hM"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-red-600 bg-red-50 hover:bg-red-100 border border-red-200 rounded-full transition-all shadow-sm hover:scale-105 shrink-0 self-start sm:self-center"
                title="Xem video hướng dẫn Soạn giáo án trên YouTube"
              >
                <Youtube className="w-4 h-4 text-red-600" />
                Video hướng dẫn
              </a>
            </CardHeader>
            <CardContent className="space-y-5">
              {/* PHẦN 1: THÔNG TIN CHUNG MÔN HỌC, NGÀY SOẠN & TUẦN DẠY */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 rounded-xl bg-slate-50 border border-slate-200/80">
                <div className="space-y-2">
                  <Label htmlFor="subject-select" className="text-xs font-semibold text-slate-700">Môn học</Label>
                  <select
                    id="subject-select"
                    className="flex h-10 w-full rounded-md border border-input bg-white px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                    value={selectedSubject}
                    onChange={(e) => setSelectedSubject(e.target.value)}
                  >
                    <option value="">Chọn môn học...</option>
                    {subjects.map(s => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-semibold text-slate-700">Ngày soạn</Label>
                    <span className="text-[10px] text-slate-500 font-medium">Tuần soạn (trước 1 tuần)</span>
                  </div>
                  <Popover>
                    <PopoverTrigger
                      className={cn(
                        buttonVariants({ variant: "outline" }),
                        "w-full justify-start text-left font-normal bg-white h-10 text-sm",
                        !prepDate && "text-muted-foreground"
                      )}
                    >
                      <CalendarIcon className="mr-2 h-4 w-4 text-primary" />
                      {prepDate ? format(prepDate, 'dd/MM/yyyy') : <span>Chọn ngày soạn</span>}
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0" align="start">
                      <Calendar
                        mode="single"
                        selected={prepDate}
                        onSelect={(date) => date && handlePrepDateChange(date)}
                        initialFocus
                        locale={vi}
                      />
                    </PopoverContent>
                  </Popover>
                  <div className="grid grid-cols-2 gap-1 bg-slate-200/70 p-0.5 rounded-md">
                    <button
                      type="button"
                      onClick={() => updatePrepDateMode('same')}
                      className={cn(
                        "py-1 px-1.5 rounded text-[10px] font-semibold transition-all text-center",
                        prepDateMode === 'same'
                          ? "bg-white text-primary shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      )}
                      title="Soạn trước 2 tuần trong cùng ngày soạn (VD: soạn Tuần 1 cho cả Tuần 2 & 3)"
                    >
                      Chung ngày soạn
                    </button>
                    <button
                      type="button"
                      onClick={() => updatePrepDateMode('per_week')}
                      className={cn(
                        "py-1 px-1.5 rounded text-[10px] font-semibold transition-all text-center",
                        prepDateMode === 'per_week'
                          ? "bg-white text-primary shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      )}
                      title="Mỗi giáo án tự lùi ngày soạn đúng 1 tuần trước tuần dạy của giáo án đó"
                    >
                      Lùi 1 tuần/bài
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-semibold text-slate-700">Tuần dạy File 1 (Thứ 2)</Label>
                    <span className="text-[10px] text-emerald-600 font-semibold">Tuần kế tiếp tuần soạn</span>
                  </div>
                  <Popover>
                    <PopoverTrigger
                      className={cn(
                        buttonVariants({ variant: "outline" }),
                        "w-full justify-start text-left font-normal bg-white h-10 text-sm",
                        !teachingWeekStart && "text-muted-foreground"
                      )}
                    >
                      <CalendarIcon className="mr-2 h-4 w-4 text-emerald-600" />
                      {teachingWeekStart ? `Thứ 2, ${format(teachingWeekStart, 'dd/MM/yyyy')}` : <span>Chọn Thứ 2 đầu tuần</span>}
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0" align="start">
                      <Calendar
                        mode="single"
                        selected={teachingWeekStart}
                        onSelect={(date) => date && setTeachingWeekStart(startOfWeek(date, { weekStartsOn: 1 }))}
                        initialFocus
                        locale={vi}
                      />
                    </PopoverContent>
                  </Popover>
                  <p className="text-[10px] text-slate-500 truncate">
                    Dạy: {format(teachingWeekStart, 'dd/MM')} - {format(addDays(teachingWeekStart, 5), 'dd/MM/yyyy')} | Ký: Thứ 7 ({format(addDays(teachingWeekStart, -2), 'dd/MM/yyyy')})
                  </p>
                </div>

                <div className="md:col-span-3 flex items-center space-x-2 py-2 px-3 bg-white rounded-lg border border-slate-200">
                  <Switch 
                    id="create-schedule-table"
                    checked={createScheduleTable}
                    onCheckedChange={setCreateScheduleTable}
                  />
                  <Label htmlFor="create-schedule-table" className="text-xs cursor-pointer">
                    <span className="font-semibold text-slate-800">Tạo bảng lịch dạy chi tiết</span>
                    <span className="text-slate-500 ml-1">(Tắt = ghi dòng đơn giản: Tiết X. Ngày dạy: ...)</span>
                  </Label>
                </div>

                {/* Ngày nghỉ lễ / sự kiện trường cần bỏ qua */}
                <div className="md:col-span-3 flex flex-wrap items-center gap-2 py-2 px-3 bg-white rounded-lg border border-slate-200">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                    <CalendarOff className="w-3.5 h-3.5 text-amber-600" />
                    <span>Ngày nghỉ lễ / bỏ qua:</span>
                  </div>
                  <Popover>
                    <PopoverTrigger
                      className={cn(
                        buttonVariants({ variant: "outline", size: "sm" }),
                        "h-7 px-2.5 text-[11px] bg-slate-50 hover:bg-amber-50 border-dashed border-amber-300 text-amber-800"
                      )}
                    >
                      <Plus className="w-3 h-3 mr-1" /> Thêm ngày nghỉ
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0" align="start">
                      <Calendar
                        mode="single"
                        selected={undefined}
                        onSelect={(date) => date && toggleExcludedDate(date)}
                        initialFocus
                        locale={vi}
                      />
                    </PopoverContent>
                  </Popover>

                  {excludedDates.length === 0 ? (
                    <span className="text-[10px] text-slate-400 italic">
                      (Không có — thêm ngày lễ như 20/11, 30/4 để phần mềm tự trượt tiết sang buổi kế tiếp)
                    </span>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {excludedDates.map(iso => {
                        const d = parseIsoDate(iso);
                        return (
                          <span
                            key={iso}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-medium"
                          >
                            {d ? format(d, 'dd/MM/yyyy') : iso}
                            <button
                              type="button"
                              onClick={() => removeExcludedDate(iso)}
                              className="text-amber-700 hover:text-red-600"
                              title="Xóa ngày nghỉ này"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {classes.length > 0 && (
                <div className="space-y-3 p-4 border rounded-xl bg-slate-50/70">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label className="text-xs font-bold text-slate-800">Chọn lớp áp dụng giáo án này:</Label>
                    <div className="flex items-center gap-2 bg-white px-2.5 py-1 rounded-full border border-slate-200 shadow-2xs">
                      <Clock className="w-3.5 h-3.5 text-amber-600" />
                      <Label htmlFor="toggle-delayed-classes" className="text-[11px] font-semibold text-slate-700 cursor-pointer">
                        Xử lý lớp chậm tiết
                      </Label>
                      <Switch
                        id="toggle-delayed-classes"
                        checked={enableDelayedClasses}
                        onCheckedChange={toggleDelayedClassesMode}
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-4">
                    {classes.map(className => (
                      <div key={className} className="flex items-center space-x-2">
                        <input
                          type="checkbox"
                          id={`class-${className}`}
                          checked={selectedClasses.includes(className)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedClasses(prev => [...prev, className]);
                            } else {
                              setSelectedClasses(prev => prev.filter(c => c !== className));
                            }
                          }}
                          className="w-4 h-4 text-primary rounded border-gray-300 focus:ring-primary"
                        />
                        <Label htmlFor={`class-${className}`} className="text-xs font-medium cursor-pointer">
                          {className} <span className="text-slate-500 text-[11px] ml-0.5">
                            ({(() => {
                              let classSessions = schedule.filter(s => s.className === className && isSubjectMatching(s.subject, selectedSubject));
                              if (classSessions.length === 0) classSessions = schedule.filter(s => s.className === className);
                              return classSessions.map(s => `Thứ ${s.dayOfWeek === 0 ? 'CN' : s.dayOfWeek + 1} (${s.period || '?'})`).join(', ');
                            })()})
                          </span>
                        </Label>
                      </div>
                    ))}
                  </div>

                  {enableDelayedClasses && selectedClasses.length > 0 && (
                    <div className="mt-2 p-3 rounded-xl bg-amber-50/80 border border-amber-200 space-y-2.5 animate-in fade-in slide-in-from-top-1">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200/70 pb-2">
                        <div>
                          <div className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5 text-amber-700" />
                            Cấu hình từng lớp chậm tiết / nghỉ riêng / dạy bù
                          </div>
                          <p className="text-[10px] text-amber-800/90">
                            Thiết lập số tiết chậm sẵn hoặc thêm ngày nghỉ riêng &amp; buổi dạy bù để tự tính nối tiếp chính xác.
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={resetAllClassDelays}
                          className="h-7 px-2 text-[11px] text-amber-900 hover:bg-amber-200/60 gap-1"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Đặt lại tiến độ
                        </Button>
                      </div>

                      <div className="space-y-2">
                        {selectedClasses.map(cls => {
                          const cfg: ClassDelayConfig = classDelays[cls] || { delayPeriods: 0 };
                          const delayNum = cfg.delayPeriods || 0;
                          const classExcluded = cfg.excludedDates || [];
                          const classMakeups = cfg.makeupSessions || [];

                          return (
                            <div
                              key={cls}
                              className="p-2.5 rounded-lg bg-white border border-amber-200/80 space-y-2 shadow-2xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <span className="font-bold text-xs text-slate-900 px-2 py-0.5 rounded bg-slate-100">
                                    {cls}
                                  </span>
                                  {delayNum > 0 ? (
                                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300">
                                      Chậm {delayNum} tiết
                                    </span>
                                  ) : (
                                    <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                                      Đúng tiến độ
                                    </span>
                                  )}
                                  {classMakeups.length > 0 && (
                                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                                      +{classMakeups.length} buổi bù
                                    </span>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5">
                                  {/* Stepper số tiết chậm */}
                                  <div className="flex items-center border border-slate-200 rounded-md bg-slate-50 h-7">
                                    <span className="text-[10px] text-slate-600 px-1.5 font-medium">Chậm:</span>
                                    <button
                                      type="button"
                                      onClick={() => setClassDelayPeriods(cls, delayNum - 1)}
                                      disabled={delayNum <= 0}
                                      className="px-2 h-full text-xs font-bold text-slate-700 hover:bg-slate-200 disabled:opacity-40"
                                      title="Giảm 1 tiết chậm"
                                    >
                                      -
                                    </button>
                                    <span className="px-2 text-xs font-bold text-amber-800 min-w-[24px] text-center">
                                      {delayNum}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => setClassDelayPeriods(cls, delayNum + 1)}
                                      disabled={delayNum >= 20}
                                      className="px-2 h-full text-xs font-bold text-slate-700 hover:bg-slate-200 disabled:opacity-40"
                                      title="Tăng 1 tiết chậm"
                                    >
                                      +
                                    </button>
                                  </div>

                                  {/* Nút thêm ngày nghỉ riêng của lớp */}
                                  <Popover>
                                    <PopoverTrigger
                                      className={cn(
                                        buttonVariants({ variant: 'outline', size: 'sm' }),
                                        'h-7 px-2 text-[10px] border-dashed border-amber-400 text-amber-900 bg-amber-50/60 hover:bg-amber-100'
                                      )}
                                    >
                                      <CalendarOff className="w-3 h-3 mr-1" /> + Nghỉ riêng
                                    </PopoverTrigger>
                                    <PopoverContent className="w-auto p-0" align="end">
                                      <Calendar
                                        mode="single"
                                        selected={undefined}
                                        onSelect={(date) => date && toggleClassExcludedDate(cls, date)}
                                        initialFocus
                                        locale={vi}
                                      />
                                    </PopoverContent>
                                  </Popover>

                                  {/* Nút thêm buổi dạy bù */}
                                  <Popover>
                                    <PopoverTrigger
                                      className={cn(
                                        buttonVariants({ variant: 'outline', size: 'sm' }),
                                        'h-7 px-2 text-[10px] border-dashed border-blue-400 text-blue-800 bg-blue-50/60 hover:bg-blue-100'
                                      )}
                                    >
                                      <Plus className="w-3 h-3 mr-1" /> Dạy bù
                                    </PopoverTrigger>
                                    <PopoverContent className="w-auto p-2.5 space-y-2" align="end">
                                      <div className="space-y-1">
                                        <Label className="text-[11px] font-semibold text-slate-700">
                                          Tiết TKB buổi dạy bù ({cls}):
                                        </Label>
                                        <Input
                                          value={makeupPeriodInput[cls] ?? ''}
                                          onChange={(e) =>
                                            setMakeupPeriodInput(prev => ({ ...prev, [cls]: e.target.value }))
                                          }
                                          placeholder="VD: Tiết 4 hoặc 4(c)"
                                          className="h-7 text-xs"
                                        />
                                      </div>
                                      <Calendar
                                        mode="single"
                                        selected={undefined}
                                        onSelect={(date) =>
                                          date && addClassMakeupSession(cls, date, makeupPeriodInput[cls])
                                        }
                                        initialFocus
                                        locale={vi}
                                      />
                                    </PopoverContent>
                                  </Popover>
                                </div>
                              </div>

                              {(classExcluded.length > 0 || classMakeups.length > 0) && (
                                <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-100">
                                  {classExcluded.map(iso => {
                                    const d = parseIsoDate(iso);
                                    return (
                                      <span
                                        key={`ex-${iso}`}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-medium"
                                      >
                                        Nghỉ: {d ? format(d, 'dd/MM') : iso}
                                        <button
                                          type="button"
                                          onClick={() => removeClassExcludedDate(cls, iso)}
                                          className="hover:text-red-600"
                                          title="Xóa ngày nghỉ lớp này"
                                        >
                                          <X className="w-2.5 h-2.5" />
                                        </button>
                                      </span>
                                    );
                                  })}
                                  {classMakeups.map((mk, mIdx) => {
                                    const d = parseIsoDate(mk.isoDate);
                                    return (
                                      <span
                                        key={`mk-${mk.isoDate}-${mIdx}`}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-100 text-blue-900 border border-blue-300 text-[10px] font-medium"
                                      >
                                        Bù: {d ? format(d, 'dd/MM') : mk.isoDate}
                                        {mk.period ? ` (${mk.period})` : ''}
                                        <button
                                          type="button"
                                          onClick={() => removeClassMakeupSession(cls, mIdx)}
                                          className="hover:text-red-600"
                                          title="Xóa buổi dạy bù này"
                                        >
                                          <X className="w-2.5 h-2.5" />
                                        </button>
                                      </span>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      <div className="flex items-center justify-between pt-1">
                        <label className="inline-flex items-center gap-2 text-[11px] text-amber-950 font-medium cursor-pointer">
                          <input
                            type="checkbox"
                            checked={showDelayNoteInTable}
                            onChange={(e) => {
                              setShowDelayNoteInTable(e.target.checked);
                              localStorage.setItem('lesson-plan-show-delay-note', String(e.target.checked));
                            }}
                            className="w-3.5 h-3.5 rounded border-amber-400 text-amber-700"
                          />
                          <span>Ghi chú &quot;(Chậm X tiết)&quot; &amp; &quot;(Dạy bù)&quot; vào cột Ghi chú của bảng lịch dạy</span>
                        </label>
                      </div>
                    </div>
                  )}

                  <p className="text-[10px] text-slate-400 italic">
                    * Chỉ những lớp được tích chọn mới xuất hiện trong bảng lịch dạy của giáo án này.
                  </p>
                </div>
              )}

              {/* PHẦN 2: DANH SÁCH FILE GIÁO ÁN */}
              <div className="space-y-3 pt-1">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Label className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                      <Files className="w-4 h-4 text-primary" />
                      Danh sách File giáo án cần soạn:
                    </Label>
                    <span className="text-xs px-2 py-0.5 rounded-full bg-primary/10 text-primary font-bold">
                      {files.length} file
                    </span>
                  </div>

                  {files.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      {files.length === 2 && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => moveFile(0, 1)}
                          className="h-7 px-2.5 text-xs text-slate-700 bg-white border-slate-200 hover:bg-slate-50 gap-1 cursor-pointer"
                          title="Đổi thứ tự File 1 và File 2"
                        >
                          <ArrowUpDown className="w-3 h-3 text-slate-500" />
                          <span>Đổi thứ tự</span>
                        </Button>
                      )}
                      <label
                        htmlFor="add-more-files-btn"
                        className="h-7 px-2.5 text-xs inline-flex items-center gap-1 text-primary bg-primary/10 hover:bg-primary/20 rounded-md font-semibold cursor-pointer transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Thêm file tuần sau</span>
                      </label>
                      <input
                        id="add-more-files-btn"
                        type="file"
                        className="hidden"
                        accept=".docx"
                        multiple
                        onChange={(e) => {
                          if (e.target.files) handleFilesSelected(e.target.files);
                          e.target.value = '';
                        }}
                      />
                    </div>
                  )}
                </div>

                {files.length === 0 ? (
                  <div className="flex items-center justify-center w-full">
                    <label className="flex flex-col items-center justify-center w-full h-36 border-2 border-dashed rounded-xl cursor-pointer bg-slate-50 hover:bg-slate-100 border-primary/30 hover:border-primary transition-all group">
                      <div className="flex flex-col items-center justify-center pt-5 pb-6 text-center px-4">
                        <FileUp className="w-9 h-9 mb-2 text-primary group-hover:scale-110 transition-transform" />
                        <p className="mb-1 text-sm text-slate-700 font-semibold">
                          Nhấp hoặc kéo thả file Word (.docx) vào đây
                        </p>
                        <p className="text-xs text-slate-500 font-medium">
                          💡 Có thể chọn cùng lúc nhiều file giáo án liên tiếp (tự chia tiết dư sang tuần kế tiếp)
                        </p>
                      </div>
                      <input 
                        id="file" 
                        type="file" 
                        className="hidden" 
                        accept=".docx" 
                        multiple
                        onChange={(e) => {
                          if (e.target.files) handleFilesSelected(e.target.files);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {files.map((f, idx) => {
                      const computed = computedByFile[idx];
                      const timing = timingByFile[idx];
                      const maxOffsetOption = Math.max(5, ...files.map(x => parseWeekOffset(x.weekOffset, 0) + 2));
                      const offsetOptions = Array.from({ length: maxOffsetOption + 1 }, (_, n) => n);
                      const overflowClasses = (computed?.classes || []).filter(
                        c => c.weeksInvolved.length > 1 || c.remainingInLastWeek > 0
                      );

                      return (
                        <div
                          key={f.id}
                          onClick={() => setActiveFileIndex(idx)}
                          className={cn(
                            "p-3.5 rounded-xl border-2 transition-all space-y-2.5 relative cursor-pointer",
                            activeFileIndex === idx
                              ? "border-primary/50 bg-primary/5/30 ring-2 ring-primary/10 shadow-xs"
                              : "border-slate-200 bg-white hover:border-slate-300"
                          )}
                        >
                          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                            <div className="flex items-center gap-2 overflow-hidden">
                              <span className={cn(
                                "px-2 py-0.5 rounded-md font-bold text-xs shrink-0",
                                idx === 0 ? "bg-blue-100 text-blue-800" : "bg-purple-100 text-purple-800"
                              )}>
                                File {idx + 1}
                              </span>
                              <span className="font-bold text-xs text-slate-800 truncate" title={f.file.name}>
                                {f.file.name}
                              </span>
                              <span className="text-[10px] text-slate-400 shrink-0">
                                ({Math.round(f.file.size / 1024)} KB)
                              </span>
                            </div>

                            <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                              {files.length > 1 && (
                                <>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    disabled={idx === 0}
                                    onClick={() => moveFile(idx, -1)}
                                    className="h-6 w-6 p-0 text-slate-500 hover:text-slate-800 disabled:opacity-30"
                                    title="Đưa lên trước"
                                  >
                                    <ChevronUp className="w-3.5 h-3.5" />
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    disabled={idx === files.length - 1}
                                    onClick={() => moveFile(idx, 1)}
                                    className="h-6 w-6 p-0 text-slate-500 hover:text-slate-800 disabled:opacity-30"
                                    title="Đưa xuống sau"
                                  >
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  </Button>
                                </>
                              )}
                              {idx > 0 && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => rechainFile(idx)}
                                  className="h-6 text-[10px] px-2 text-indigo-700 bg-indigo-50 hover:bg-indigo-100 font-semibold cursor-pointer"
                                  title="Tự động tính lại tuần và tiết tiếp nối từ File trước"
                                >
                                  <RefreshCw className="w-3 h-3 mr-1" /> Đồng bộ từ File {idx}
                                </Button>
                              )}
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => removeFile(idx)}
                                className="h-6 w-6 p-0 text-red-500 hover:text-red-700 hover:bg-red-50 cursor-pointer"
                                title="Xóa file này"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </Button>
                            </div>
                          </div>

                          {idx > 0 && (
                            <div className="px-2.5 py-1 rounded-md bg-purple-50/80 border border-purple-100 flex items-center justify-between text-[11px] text-purple-900 font-medium">
                              <span className="flex items-center gap-1 font-semibold">
                                <span>✨</span> Tự động nối tiếp tuần &amp; tiết dư từ File {idx}
                              </span>
                              <span className="text-[10px] text-purple-600">Sửa ô bất kỳ sẽ tự cập nhật các file sau</span>
                            </div>
                          )}

                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5" onClick={(e) => e.stopPropagation()}>
                            <div className="space-y-1">
                              <Label className="text-[11px] font-semibold text-slate-700">Tuần bắt đầu</Label>
                              <Input
                                placeholder="VD: 2"
                                value={f.weekNumber}
                                onChange={(e) => handleFileChangeField(idx, 'weekNumber', e.target.value)}
                                className="h-8 text-xs font-semibold bg-white"
                              />
                            </div>

                            <div className="space-y-1">
                              <Label className="text-[11px] font-semibold text-slate-700">Tiết PPCT (Đầu)</Label>
                              <Input
                                placeholder="VD: 1"
                                value={f.periodNumber}
                                onChange={(e) => handleFileChangeField(idx, 'periodNumber', e.target.value)}
                                className="h-8 text-xs font-semibold bg-white"
                              />
                            </div>

                            <div className="space-y-1">
                              <Label className="text-[11px] font-semibold text-slate-700">Số tiết dạy</Label>
                              <Input
                                type="number"
                                min="1"
                                placeholder="VD: 3"
                                value={f.lessonCount}
                                onChange={(e) => handleFileChangeField(idx, 'lessonCount', e.target.value)}
                                className="h-8 text-xs font-semibold bg-white"
                              />
                            </div>

                            <div className="space-y-1">
                              <Label className="text-[11px] font-semibold text-slate-700">Mốc tuần bắt đầu</Label>
                              <select
                                className="flex h-8 w-full rounded-md border border-input bg-white px-2 text-xs font-medium"
                                value={f.weekOffset}
                                onChange={(e) => handleFileChangeField(idx, 'weekOffset', e.target.value)}
                              >
                                {offsetOptions.map(off => {
                                  const wStart = addDays(teachingWeekStart, off * 7);
                                  const wEnd = addDays(wStart, 5);
                                  const label =
                                    off === 0
                                      ? `Cùng tuần File 1 (${format(wStart, 'dd/MM')} - ${format(wEnd, 'dd/MM')})`
                                      : `+${off} tuần (${format(wStart, 'dd/MM')} - ${format(wEnd, 'dd/MM')})`;
                                  return (
                                    <option key={off} value={String(off)}>
                                      {label}
                                    </option>
                                  );
                                })}
                              </select>
                            </div>
                          </div>

                          <div
                            className="mt-2 pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <span className="text-emerald-700 font-semibold flex items-center gap-1">
                              📅 Dạy Tuần {computed?.weekRangeLabel || f.weekNumber || '?'}:{' '}
                              {computed?.earliestTeachingDate && computed?.latestTeachingDate
                                ? computed.earliestTeachingDate.getTime() === computed.latestTeachingDate.getTime()
                                  ? format(computed.earliestTeachingDate, 'dd/MM/yyyy')
                                  : `${format(computed.earliestTeachingDate, 'dd/MM')} - ${format(computed.latestTeachingDate, 'dd/MM/yyyy')}`
                                : `Thứ 2 (${format(getFileWeekStartDate(f, idx), 'dd/MM')}) - Thứ 7 (${format(addDays(getFileWeekStartDate(f, idx), 5), 'dd/MM/yyyy')})`}
                            </span>

                            {files.length > 1 && idx > 0 ? (
                              <span className="text-purple-700 font-semibold flex items-center gap-1">
                                🔗 Gộp chung file (ký cuối theo File 1)
                              </span>
                            ) : (
                              <span className="text-blue-700 font-semibold flex items-center gap-1">
                                {files.length > 1 ? '🖋️ Ký cuối file gộp (theo File 1): ' : '🖋️ Ký: '}
                                {timing?.signingDate
                                  ? `Thứ 7 (${format(timing.signingDate, 'dd/MM/yyyy')})`
                                  : 'Để trống'}
                              </span>
                            )}

                            <div className="flex items-center gap-1 text-slate-500">
                              <span>Ngày soạn:</span>
                              <Popover>
                                <PopoverTrigger className="font-bold text-slate-700 hover:text-primary underline decoration-dotted underline-offset-2 cursor-pointer">
                                  {format(getFilePrepDate(f, idx), 'dd/MM/yyyy')}
                                </PopoverTrigger>
                                <PopoverContent className="w-auto p-0" align="end">
                                  <Calendar
                                    mode="single"
                                    selected={getFilePrepDate(f, idx)}
                                    onSelect={(date) =>
                                      date && handleFileChangeField(idx, 'prepDate', toIsoDate(date))
                                    }
                                    initialFocus
                                    locale={vi}
                                  />
                                </PopoverContent>
                              </Popover>
                              {timing?.isCustomPrepDate && (
                                <button
                                  type="button"
                                  onClick={() => handleFileChangeField(idx, 'prepDate', undefined)}
                                  className="text-slate-400 hover:text-red-500"
                                  title="Quay về dùng Ngày soạn chung"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Thông báo tràn tuần / tiết dư / tự né ngày nghỉ */}
                          {(overflowClasses.length > 0 || (computed?.skippedHolidays?.length || 0) > 0) && (
                            <div className="flex flex-wrap gap-1.5 text-[10px]">
                              {overflowClasses.slice(0, 2).map(cls => {
                                const hasOverflow = cls.weeksInvolved.length > 1;
                                const labelParts: string[] = [];
                                if (hasOverflow) labelParts.push(`tràn Tuần ${cls.weeksInvolved.join(' → ')}`);
                                if (cls.remainingInLastWeek > 0) {
                                  labelParts.push(`Tuần ${cls.lastWeekNumber} còn dư ${cls.remainingInLastWeek} tiết`);
                                }
                                return (
                                  <span
                                    key={cls.className}
                                    className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-800 border border-indigo-200 font-medium"
                                  >
                                    ⚡ {cls.className}: {labelParts.join(', ')}
                                  </span>
                                );
                              })}
                              {(computed?.skippedHolidays?.length || 0) > 0 && (
                                <span className="px-2 py-0.5 rounded-md bg-teal-50 text-teal-800 border border-teal-200 font-medium">
                                  🏖️ Đã tự né ngày nghỉ:{' '}
                                  {computed.skippedHolidays
                                    .map(iso => {
                                      const d = parseIsoDate(iso);
                                      return d ? format(d, 'dd/MM') : iso;
                                    })
                                    .join(', ')}
                                </span>
                              )}
                            </div>
                          )}

                          {/* Cảnh báo logic thời gian */}
                          {timing && timing.warnings.length > 0 && (
                            <div
                              className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-[10px] text-amber-900 space-y-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {timing.warnings.map((w, wi) => (
                                <div key={wi} className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="flex items-center gap-1 font-medium">
                                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                    {w.message}
                                  </span>
                                  {w.suggestedPrepDate && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (files.length <= 1 && !timing.isCustomPrepDate) {
                                          handlePrepDateChange(w.suggestedPrepDate!);
                                        } else {
                                          handleFileChangeField(idx, 'prepDate', toIsoDate(w.suggestedPrepDate!));
                                        }
                                        toast.success(`Đã đưa ngày soạn về Thứ 7 (${format(w.suggestedPrepDate!, 'dd/MM/yyyy')})`);
                                      }}
                                      className="px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-700 text-white font-semibold shrink-0"
                                    >
                                      Đổi ngày soạn về Thứ 7 ({format(w.suggestedPrepDate, 'dd/MM')})
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    <div className="pt-1">
                      <label 
                        htmlFor="add-extra-file"
                        className="w-full py-2.5 px-4 border-2 border-dashed border-primary/40 hover:border-primary rounded-xl text-xs font-semibold text-primary hover:bg-primary/5 cursor-pointer transition-all flex items-center justify-center gap-2 text-center"
                      >
                        <Plus className="w-4 h-4" />
                        Thêm file giáo án tuần tiếp theo (.docx)
                      </label>
                      <input
                        id="add-extra-file"
                        type="file"
                        className="hidden"
                        accept=".docx"
                        multiple
                        onChange={(e) => {
                          if (e.target.files) handleFilesSelected(e.target.files);
                          e.target.value = '';
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            </CardContent>
            <CardFooter className="flex flex-col sm:flex-row gap-3 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={handleQuickSign}
                disabled={isProcessing || files.length === 0}
                className="w-full sm:w-1/2 h-12 text-sm sm:text-base font-bold border-2 border-emerald-600 text-emerald-700 hover:bg-emerald-50 bg-emerald-50/40 shadow-sm flex items-center justify-center gap-2 transition-all hover:scale-[1.01]"
                title="Ký ngay vào đúng vị trí giáo viên mà không làm thay đổi các phần khác của giáo án"
              >
                {isProcessing ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <PenTool className="w-5 h-5 text-emerald-600" />
                )}
                <span>
                  {files.length > 1 ? `🖋️ Gộp & Ký ${files.length} giáo án (1 file)` : '🖋️ Ký giáo án (Chỉ chèn chữ ký)'}
                </span>
              </Button>

              <Button 
                type="button"
                onClick={handleProcess} 
                className="w-full sm:w-1/2 h-12 text-sm sm:text-base font-semibold shadow-sm flex items-center justify-center gap-2" 
                disabled={isProcessing || files.length === 0 || !selectedSubject || files.some(f => !f.weekNumber || !f.periodNumber)}
                title="Soạn giáo án đầy đủ: Điền tuần, tiết, ngày dạy, năng lực số và ký duyệt"
              >
                {isProcessing ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    {files.length > 1 ? `Đang gộp & xử lý ${files.length} file...` : 'Đang xử lý 1 file...'}
                  </>
                ) : (
                  <>
                    <FileDown className="w-5 h-5" />
                    {files.length > 1 ? `Gộp & Xử lý (${files.length} file → 1 file)` : 'Xử lý toàn diện & Tải xuống'}
                  </>
                )}
              </Button>
            </CardFooter>
          </Card>

          {/* BANNER KẾT QUẢ TẢI XUỐNG */}
          {processedResults && (
            <div className="p-4 rounded-xl bg-emerald-50 border-2 border-emerald-300 shadow-sm space-y-3 animate-in fade-in slide-in-from-top-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xl">🎉</span>
                  <div>
                    <h4 className="text-sm font-bold text-emerald-950">
                      {processedResults.mergedCount && processedResults.mergedCount > 1
                        ? `Đã gộp & xử lý thành công ${processedResults.mergedCount} giáo án thành 1 file Word!`
                        : `Đã xử lý & Tải xuống thành công ${processedResults.files.length} file giáo án!`}
                    </h4>
                    <p className="text-xs text-emerald-700">
                      Nếu trình duyệt chặn tải tự động, thầy/cô có thể bấm tải trực tiếp bên dưới:
                    </p>
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 pt-1 border-t border-emerald-200">
                {processedResults.files.map((res, i) => (
                  <a
                    key={i}
                    href={res.url}
                    download={res.name}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-white hover:bg-emerald-100 border border-emerald-300 rounded-lg shadow-xs"
                  >
                    <Download className="w-3.5 h-3.5 text-emerald-600" />
                    <span className="truncate max-w-[340px]">
                      {processedResults.files.length === 1 ? res.name : `File ${i + 1}: ${res.name}`}
                    </span>
                  </a>
                ))}
              </div>
            </div>
          )}

          <Card className="border-primary/20 bg-primary/5">
            <CardHeader className="pb-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <CardTitle className="text-sm font-bold flex items-center gap-2 text-primary">
                    <CheckCircle2 className="w-4 h-4" />
                    Xem trước & Cấu hình lớp
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Điều chỉnh tiết bắt đầu từng lớp hoặc xem tổng quan lịch dạy cả đợt đối chiếu Lịch báo giảng.
                  </CardDescription>
                </div>
                {files.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1 bg-white p-1 rounded-lg border border-primary/20 shadow-xs self-start">
                    {files.map((f, idx) => (
                      <button
                        key={f.id || idx}
                        type="button"
                        onClick={() => {
                          setPreviewMode('single');
                          setActiveFileIndex(idx);
                        }}
                        className={cn(
                          "px-2.5 py-1 text-xs font-semibold rounded-md transition-all flex items-center gap-1.5",
                          previewMode === 'single' && activeFileIndex === idx
                            ? "bg-primary text-white shadow-xs"
                            : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                        )}
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>File {idx + 1}</span>
                        {f.weekNumber && <span className="text-[10px] opacity-80">(T.{f.weekNumber})</span>}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setPreviewMode('all')}
                      className={cn(
                        "px-2.5 py-1 text-xs font-semibold rounded-md transition-all flex items-center gap-1",
                        previewMode === 'all'
                          ? "bg-emerald-600 text-white shadow-xs"
                          : "text-emerald-700 hover:bg-emerald-50"
                      )}
                    >
                      <TableProperties className="w-3.5 h-3.5" />
                      <span>Tổng quan ({files.length} file)</span>
                    </button>
                  </div>
                )}
              </div>
            </CardHeader>
            <CardContent>
              {previewMode === 'all' && files.length > 1 && schedule.length > 0 && selectedSubject ? (
                <div className="space-y-2">
                  <div className="rounded-lg border bg-white overflow-x-auto shadow-xs">
                    <Table>
                      <TableHeader className="bg-slate-50">
                        <TableRow>
                          <TableHead className="text-[10px] h-8">Giáo án</TableHead>
                          <TableHead className="text-[10px] h-8">Lớp</TableHead>
                          <TableHead className="text-[10px] h-8">Thứ</TableHead>
                          <TableHead className="text-[10px] h-8">Ngày dạy</TableHead>
                          <TableHead className="text-[10px] h-8 text-center">Tiết PPCT</TableHead>
                          <TableHead className="text-[10px] h-8 text-center">Tiết TKB</TableHead>
                          <TableHead className="text-[10px] h-8 text-center">Tuần</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {files.flatMap((f, fIdx) => {
                          const comp = computedByFile[fIdx];
                          if (!comp) return [];
                          return comp.classes.flatMap(cls =>
                            cls.sessions.map((s, sIdx) => (
                              <TableRow key={`${f.id}-${cls.className}-${sIdx}`}>
                                <TableCell className="py-1.5 text-[10px] font-semibold text-slate-700">
                                  File {fIdx + 1}
                                </TableCell>
                                <TableCell className="py-1.5 text-[10px] font-bold">{cls.className}</TableCell>
                                <TableCell className="py-1.5 text-[10px]">{s.dayLabel}</TableCell>
                                <TableCell className="py-1.5 text-[10px] text-primary font-medium">
                                  {s.dateStr}
                                  {s.isMakeup && (
                                    <span className="ml-1 px-1 py-0.2 rounded bg-blue-100 text-blue-800 text-[9px] font-semibold">
                                      Bù
                                    </span>
                                  )}
                                </TableCell>
                                <TableCell className="py-1.5 text-[10px] text-center font-semibold">{s.ppctNum}</TableCell>
                                <TableCell className="py-1.5 text-[10px] text-center">{s.tkbLabel || '-'}</TableCell>
                                <TableCell className="py-1.5 text-[10px] text-center font-bold text-red-600">
                                  Tuần {s.weekNum}
                                  {sIdx === 0 && cls.delayedPeriods > 0 && (
                                    <span className="block text-[9px] font-medium text-amber-700">
                                      Chậm {cls.delayedPeriods}t
                                    </span>
                                  )}
                                </TableCell>
                              </TableRow>
                            ))
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                  {(() => {
                    const lastComputed = computedByFile[files.length - 1];
                    const spares = (lastComputed?.classes || []).filter(c => c.remainingInLastWeek > 0);
                    if (spares.length === 0) return null;
                    return (
                      <p className="text-[10px] text-indigo-700 font-medium bg-indigo-50 px-2.5 py-1 rounded border border-indigo-200">
                        ⚡ Sau File {files.length}:{' '}
                        {spares.map(c => `${c.className} còn dư ${c.remainingInLastWeek} tiết ở Tuần ${c.lastWeekNumber}`).join(' · ')}
                      </p>
                    );
                  })()}
                </div>
              ) : calculatedDates.length > 0 ? (
                <div className="rounded-lg border bg-white overflow-hidden shadow-xs">
                  <Table>
                    <TableHeader className="bg-slate-50">
                      <TableRow>
                        <TableHead className="text-[10px] h-8">Lớp</TableHead>
                        <TableHead className="text-[10px] h-8">Bắt đầu từ</TableHead>
                        <TableHead className="text-[10px] h-8">Lịch dạy dự kiến</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {calculatedDates.map((d, i) => {
                        const currentVal = (activeFile ? activeFile.classOffsets[d.className] : classOffsets[d.className]) || 1;
                        return (
                          <TableRow key={i}>
                            <TableCell className="py-2 text-[10px] font-medium">{d.className}</TableCell>
                            <TableCell className="py-2">
                              <select
                                className="h-6 w-full rounded border bg-white text-[10px] px-1 focus:ring-1 focus:ring-primary outline-none"
                                value={currentVal}
                                onChange={(e) => handleOffsetChange(d.className, parseInt(e.target.value, 10))}
                              >
                                {getClassSessions(d.className).map((s) => (
                                  <option key={s.index} value={s.index}>
                                    T.{s.weekNum} - {s.dayLabel} ({s.shortDate}) {s.period ? `(${s.period})` : `(Tiết ${s.index})`}{s.isMakeup ? ' [Dạy bù]' : ''}
                                  </option>
                                ))}
                              </select>
                            </TableCell>
                            <TableCell className="py-2 text-[10px] text-primary font-medium">
                              <div>{d.date}</div>
                              {d.sessions.length > 0 && (
                                <div className="text-[9px] text-slate-500 font-normal flex flex-wrap items-center gap-1">
                                  <span>
                                    PPCT: {d.sessions.map(s => s.ppctNum).join(', ')}
                                    {d.remainingInLastWeek > 0 ? ` · T.${d.lastWeekNumber} dư ${d.remainingInLastWeek}t` : ''}
                                  </span>
                                  {d.delayedPeriods > 0 && (
                                    <span className="px-1 rounded bg-amber-100 text-amber-800 font-semibold">
                                      Chậm {d.delayedPeriods}t
                                    </span>
                                  )}
                                  {d.makeupCount > 0 && (
                                    <span className="px-1 rounded bg-blue-100 text-blue-800 font-semibold">
                                      +{d.makeupCount} bù
                                    </span>
                                  )}
                                </div>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              ) : (
                <div className="text-center py-6 text-xs text-slate-400 italic">
                  {schedule.length === 0 
                    ? "Chưa có lịch dạy. Hãy vào Cài đặt." 
                    : "Chọn môn học và ngày soạn để xem trước."}
                </div>
              )}
              <p className="text-[9px] text-slate-400 mt-3 italic leading-tight">
                * "Bắt đầu từ" giúp xử lý các lớp lệch tiết hoặc ăn nốt tiết dư tuần trước{files.length > 1 ? ` (đang cấu hình File ${activeFileIndex + 1}: ${activeFile?.weekNumber ? `Tuần ${activeFile.weekNumber}` : ''})` : ''}.
              </p>
            </CardContent>
          </Card>

          <Card className="bg-amber-50 border-amber-100">
            <CardHeader className="pb-2">
              <CardTitle className="text-xs font-bold text-amber-800 flex items-center gap-2">
                <Info className="w-3 h-3" />
                Lưu ý thông minh
              </CardTitle>
            </CardHeader>
            <CardContent className="text-[11px] text-amber-700 space-y-1.5 leading-relaxed">
              <p>• <strong>Đầu giáo án</strong> chỉ ghi <strong>Tuần</strong> (không ghi Ngày soạn); <strong>Ký duyệt</strong> tự tính vào <strong>Thứ 7</strong>.</p>
              <p>• Khi tải nhiều giáo án (VD 3 tiết + 2 tiết cho môn 2 tiết/tuần), phần mềm tự nối tiếp vào <strong>tiết dư giữa tuần</strong> và <strong>gộp thành 1 file Word</strong>.</p>
              <p>• File gộp chỉ giữ <strong>1 phần ký duyệt ở cuối</strong>, ngày ký tự động lấy theo <strong>Giáo án số 1</strong>.</p>
              <p>• Bật <strong>Xử lý lớp chậm tiết</strong> để lùi tiết, đánh dấu nghỉ riêng từng lớp hoặc thêm buổi dạy bù đuổi kịp tiến độ.</p>
              <p>• Có thể thêm <strong>Ngày nghỉ lễ</strong> ở Phần 1 để tự động trượt tiết sang buổi học kế tiếp mà không lệch PPCT.</p>
            </CardContent>
          </Card>
        </div>
<div className="lg:col-span-5 space-y-6">
          <Card className="border-teal-200 bg-teal-50/30">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm font-bold flex items-center gap-2 text-teal-700">
                  <Sparkles className="w-4 h-4" />
                  Tích hợp Năng lực số
                </CardTitle>
                <Switch 
                  checked={enableNLS} 
                  onCheckedChange={setEnableNLS} 
                />
              </div>
              <CardDescription className="text-xs">
                Sử dụng AI để tự động tích hợp các mục tiêu và hoạt động năng lực số.
              </CardDescription>
            </CardHeader>
            {enableNLS && (
              <CardContent className="space-y-4 animate-in fade-in slide-in-from-top-2">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="api-key" className="text-xs font-semibold">Gemini API Key</Label>
                    <a 
                      href="https://aistudio.google.com/app/apikey" 
                      target="_blank" 
                      rel="noreferrer"
                      className="text-[10px] text-teal-600 hover:underline flex items-center gap-1"
                    >
                      Lấy Key miễn phí
                    </a>
                  </div>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <Input 
                        id="api-key"
                        type={showApiKey ? "text" : "password"}
                        value={nlsApiKey}
                        onChange={(e) => setNlsApiKey(e.target.value)}
                        placeholder="AIza..."
                        className="pr-10 text-xs h-9"
                      />
                      <button 
                        onClick={() => setShowApiKey(!showApiKey)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                      >
                        {showApiKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="h-9 px-3 text-xs bg-teal-100 hover:bg-teal-200 text-teal-800"
                      onClick={() => {
                        localStorage.setItem('USER_GEMINI_API_KEY', nlsApiKey);
                        toast.success('Đã lưu API Key');
                      }}
                    >
                      Lưu
                    </Button>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="nls-grade" className="text-xs font-semibold">Khối lớp (cho NLS)</Label>
                  <select
                    id="nls-grade"
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-xs ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                    value={nlsGrade}
                    onChange={(e) => setNlsGrade(e.target.value as GradeType)}
                  >
                    <option value="">Chọn khối lớp...</option>
                    {GRADES.map(g => (
                      <option key={g} value={g}>{g}</option>
                    ))}
                  </select>
                </div>
                
                <div className="space-y-2">
                  <Label htmlFor="ai-model" className="text-xs font-semibold">Mô hình AI</Label>
                  <select
                    id="ai-model"
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-xs ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                    value={aiModel}
                    onChange={(e) => {
                      setAiModel(e.target.value);
                      localStorage.setItem('USER_GEMINI_AI_MODEL', e.target.value);
                    }}
                  >
                    <option value="gemini-3.7-flash">Gemini 3.7 Flash</option>
                    <option value="gemini-3.6-flash">Gemini 3.6 Flash</option>
                    <option value="gemini-3.5-flash">Gemini 3.5 Flash</option>
                    <option value="gemini-3.5-flash-lite">Gemini 3.5 Flash-Lite</option>
                    <option value="gemini-3.1-flash-lite">Gemini 3.1 Flash-Lite</option>
                    <option value="gemini-3.1-pro">Gemini 3.1 Pro</option>
                    <option value="gemini-2.5-flash">Gemini 2.5 Flash</option>
                  </select>
                </div>
                
                <div className="flex items-center space-x-2 pt-2 pb-2">
                  <Switch 
                    id="merge-periods"
                    checked={mergePeriods}
                    onCheckedChange={setMergePeriods}
                  />
                  <Label htmlFor="merge-periods" className="text-xs">
                    Gộp tiết (Bỏ "Tiết 1", "Tiết 2")
                  </Label>
                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
                  <AppendixManager 
                    type="PL1" 
                    subject={selectedSubject as any} 
                    grade={nlsGrade as any} 
                    onAppendixLoaded={setAppendix1Text} 
                  />
                  <AppendixManager 
                    type="PL3" 
                    subject={selectedSubject as any} 
                    grade={nlsGrade as any} 
                    onAppendixLoaded={setAppendix3Text} 
                  />
                </div>

                {/* TÙY CHỌN VỊ TRÍ TÍCH HỢP NĂNG LỰC SỐ */}
                <div className="space-y-2 pt-2.5 border-t border-teal-200/70 mt-2">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-bold text-teal-900 flex items-center gap-1.5">
                      <TableProperties className="w-3.5 h-3.5 text-teal-600" />
                      Vị trí tích hợp vào Bảng hoạt động:
                    </Label>
                    <span className="text-[10px] text-teal-800 bg-teal-100 px-2 py-0.5 rounded-full font-semibold border border-teal-200">
                      {nlsColumnMode === 'col1' ? 'Cột 1 (Hoạt động GV & HS)' : nlsColumnMode === 'col3' ? 'Cột 3 (Tạo cột mới)' : 'Cột 2 (Sản phẩm)'}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5 p-1 bg-teal-100/60 rounded-xl border border-teal-200">
                    {/* Nút 1: Vào Cột 1 (Khuyên dùng - Chuẩn CV 5512) */}
                    <button
                      type="button"
                      onClick={() => {
                        setNlsColumnMode('col1');
                        localStorage.setItem('USER_NLS_COLUMN_MODE', 'col1');
                        localStorage.setItem('USER_ADD_NLS_COL', 'false');
                        toast.success('Đã chọn: Tích hợp trực tiếp vào Cột 1 (Hoạt động GV & HS)');
                      }}
                      className={cn(
                        "py-2 px-1 text-center rounded-lg transition-all text-xs font-semibold flex flex-col items-center gap-1 select-none",
                        nlsColumnMode === 'col1'
                          ? "bg-teal-600 text-white shadow-xs"
                          : "text-teal-900 hover:bg-teal-100/80 bg-white/70"
                      )}
                    >
                      <div className="flex items-center gap-1">
                        <Columns2 className="w-3.5 h-3.5" />
                        <span>Vào Cột 1</span>
                      </div>
                      <span className={cn(
                        "text-[9px] px-1.5 py-0.2 rounded font-medium",
                        nlsColumnMode === 'col1' ? "bg-teal-700 text-white" : "text-emerald-700 bg-emerald-50 border border-emerald-200"
                      )}>
                        Khuyên dùng
                      </span>
                    </button>

                    {/* Nút 2: Tạo Cột 3 riêng */}
                    <button
                      type="button"
                      onClick={() => {
                        setNlsColumnMode('col3');
                        localStorage.setItem('USER_NLS_COLUMN_MODE', 'col3');
                        localStorage.setItem('USER_ADD_NLS_COL', 'true');
                        toast.success('Đã chọn: Tạo thêm Cột 3 riêng (NLS / AI)');
                      }}
                      className={cn(
                        "py-2 px-1 text-center rounded-lg transition-all text-xs font-semibold flex flex-col items-center gap-1 select-none",
                        nlsColumnMode === 'col3'
                          ? "bg-teal-600 text-white shadow-xs"
                          : "text-teal-900 hover:bg-teal-100/80 bg-white/70"
                      )}
                    >
                      <div className="flex items-center gap-1">
                        <Columns3 className="w-3.5 h-3.5" />
                        <span>Tạo Cột 3</span>
                      </div>
                      <span className={cn(
                        "text-[9px] px-1.5 py-0.2 rounded font-medium",
                        nlsColumnMode === 'col3' ? "bg-teal-700 text-white" : "text-slate-500 bg-slate-100 border border-slate-200"
                      )}>
                        Cột NLS riêng
                      </span>
                    </button>

                    {/* Nút 3: Vào Cột 2 */}
                    <button
                      type="button"
                      onClick={() => {
                        setNlsColumnMode('col2');
                        localStorage.setItem('USER_NLS_COLUMN_MODE', 'col2');
                        localStorage.setItem('USER_ADD_NLS_COL', 'false');
                        toast.success('Đã chọn: Tích hợp vào Cột 2 (Dự kiến sản phẩm)');
                      }}
                      className={cn(
                        "py-2 px-1 text-center rounded-lg transition-all text-xs font-semibold flex flex-col items-center gap-1 select-none",
                        nlsColumnMode === 'col2'
                          ? "bg-teal-600 text-white shadow-xs"
                          : "text-teal-900 hover:bg-teal-100/80 bg-white/70"
                      )}
                    >
                      <div className="flex items-center gap-1">
                        <Columns2 className="w-3.5 h-3.5" />
                        <span>Vào Cột 2</span>
                      </div>
                      <span className={cn(
                        "text-[9px] px-1.5 py-0.2 rounded font-medium",
                        nlsColumnMode === 'col2' ? "bg-teal-700 text-white" : "text-slate-500 bg-slate-100 border border-slate-200"
                      )}>
                        Sản phẩm
                      </span>
                    </button>
                  </div>

                  <div className="p-2.5 rounded-lg bg-teal-50/80 border border-teal-200/80 text-[11px] text-slate-600 leading-relaxed">
                    {nlsColumnMode === 'col1' && (
                      <p>
                        💡 Chèn trực tiếp mã NLS/AI vào <strong>Cột số 1</strong> (Hoạt động của giáo viên và học sinh). <strong>Giữ nguyên bảng 2 cột</strong> sẵn có của giáo án theo chuẩn Công văn 5512.
                      </p>
                    )}
                    {nlsColumnMode === 'col3' && (
                      <p>
                        💡 Tự động tạo thêm <strong>Cột số 3 riêng</strong> bên phải bảng với tiêu đề &quot;NLS / AI&quot; để ghi mã năng lực số.
                      </p>
                    )}
                    {nlsColumnMode === 'col2' && (
                      <p>
                        💡 Chèn trực tiếp mã NLS/AI vào <strong>Cột số 2</strong> (Dự kiến sản phẩm / Nội dung học tập).
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-teal-100 text-xs">
                  <span className="text-teal-800 text-[11px] font-medium">Ủng hộ tác giả:</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setShowCoffeeModal(true)}
                    className="h-7 px-2.5 text-xs bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-300 font-medium flex items-center gap-1.5 rounded-full"
                  >
                    <Coffee className="w-3.5 h-3.5 text-amber-600 animate-pulse" />
                    Mời tác giả 1 ly cafe
                  </Button>
                </div>



                {logs.length > 0 && (
                  <div className="bg-slate-900 rounded-lg p-3 font-mono text-[10px] text-slate-300 space-y-1 max-h-32 overflow-y-auto">
                    <div className="flex items-center gap-2 text-slate-500 border-b border-slate-800 pb-1 mb-1 uppercase tracking-tighter">
                      <Terminal className="w-3 h-3" /> Console
                    </div>
                    {logs.map((log, i) => (
                      <div key={i} className="flex gap-2">
                        <span className="text-teal-500 shrink-0 select-none">$</span>
                        <span className={cn(
                          log.startsWith("❌") ? "text-red-400" : 
                          log.startsWith("✓") || log.startsWith("✨") ? "text-emerald-400" : ""
                        )}>{log}</span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            )}
          </Card>

          <Card className="border-amber-200 bg-amber-50/30">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm font-bold flex items-center gap-2 text-amber-700">
                  <Layout className="w-4 h-4" />
                  Rút kinh nghiệm & Ký duyệt
                </CardTitle>
                <Switch 
                  checked={enableReflection} 
                  onCheckedChange={setEnableReflection} 
                />
              </div>
              <CardDescription className="text-xs">
                Chèn phần rút kinh nghiệm và chữ ký duyệt vào cuối giáo án.
              </CardDescription>
            </CardHeader>
            {enableReflection && (
              <CardContent className="space-y-3.5 animate-in fade-in slide-in-from-top-2">
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-slate-700">Họ tên giáo viên</Label>
                    <Input
                      value={reflectionSettings.teacherName || ''}
                      onChange={(e) => updateReflection('teacherName', e.target.value)}
                      placeholder="VD: Phạm Đình Quang"
                      className="h-8 text-xs bg-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-slate-700">Địa danh ký</Label>
                    <Input
                      value={reflectionSettings.location || ''}
                      onChange={(e) => updateReflection('location', e.target.value)}
                      placeholder="VD: Đường Hào"
                      className="h-8 text-xs bg-white"
                    />
                  </div>
                </div>

                {/* Cài đặt người ký theo môn học */}
                <div className="p-2.5 rounded-xl bg-gradient-to-r from-indigo-50/90 to-purple-50/90 border border-indigo-100 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-indigo-900 flex items-center gap-1.5">
                      <UserCheck className="w-3.5 h-3.5 text-indigo-600" />
                      Ký duyệt theo môn học
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowApproverModal(true)}
                      className="h-6 text-[10px] px-2 text-indigo-700 hover:text-indigo-900 hover:bg-indigo-100 font-semibold cursor-pointer"
                    >
                      ⚙️ Cài đặt theo môn
                    </Button>
                  </div>
                  {selectedSubject ? (
                    <div className="flex items-center justify-between text-[11px] bg-white px-2.5 py-1.5 rounded-lg border border-indigo-100 shadow-2xs">
                      <span className="text-slate-600 font-medium">Môn <strong>{selectedSubject}</strong>:</span>
                      <span className="font-bold text-indigo-700 flex items-center gap-1">
                        {reflectionSettings.approverTitle === 'TỔ TRƯỞNG KÝ DUYỆT' ? '👑 Tổ trưởng' : '🏅 Tổ phó'}
                        {reflectionSettings.approverName ? ` - ${reflectionSettings.approverName}` : ' (Chưa có tên)'}
                      </span>
                    </div>
                  ) : (
                    <p className="text-[10px] text-slate-500 italic">Chọn môn học ở cột bên trái để tự động nhận Tổ trưởng/Tổ phó</p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-slate-700">Chức vụ duyệt</Label>
                    <select
                      value={reflectionSettings.approverTitle || 'TỔ TRƯỞNG KÝ DUYỆT'}
                      onChange={(e) => updateReflection('approverTitle', e.target.value)}
                      className="flex h-8 w-full rounded-md border border-input bg-white px-2 py-1 text-xs"
                    >
                      <option value="TỔ TRƯỞNG KÝ DUYỆT">Tổ trưởng</option>
                      <option value="TỔ PHÓ KÝ DUYỆT">Tổ phó</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-slate-700">Tên người duyệt</Label>
                    <Input
                      value={reflectionSettings.approverName || ''}
                      onChange={(e) => updateReflection('approverName', e.target.value)}
                      placeholder="(Để trống nếu ký tay)"
                      className="h-8 text-xs bg-white"
                    />
                  </div>
                </div>

                {/* CÀI ĐẶT THỜI GIAN KÝ DUYỆT GIÁO ÁN */}
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <CalendarIcon className="w-3.5 h-3.5 text-primary" />
                      Thời gian ký duyệt:
                    </Label>
                    <span className="text-[10px] text-slate-500 font-medium">
                      {activeSigningMode === 'auto' && '⚡ T7 trước tuần dạy'}
                      {activeSigningMode === 'auto_prep_sat' && '📌 T7 cuối tuần soạn'}
                      {activeSigningMode === 'custom' && '📅 Tự chọn ngày'}
                      {activeSigningMode === 'blank' && '📝 Để trống'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 bg-slate-200/60 p-1 rounded-lg">
                    <button
                      type="button"
                      onClick={() => {
                        updateReflection('signingDateMode', 'auto');
                        updateReflection('autoSigningDate', true);
                      }}
                      className={cn(
                        "py-1.5 px-2 rounded-md text-[11px] font-semibold transition-all flex items-center justify-center gap-1",
                        activeSigningMode === 'auto'
                          ? "bg-white text-primary shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      )}
                      title="Mỗi giáo án tự lấy Thứ 7 ngay trước tuần bắt đầu dạy của giáo án đó"
                    >
                      <span>⚡</span>
                      <span>T7 trước tuần dạy</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        updateReflection('signingDateMode', 'auto_prep_sat');
                        updateReflection('autoSigningDate', true);
                      }}
                      className={cn(
                        "py-1.5 px-2 rounded-md text-[11px] font-semibold transition-all flex items-center justify-center gap-1",
                        activeSigningMode === 'auto_prep_sat'
                          ? "bg-white text-primary shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      )}
                      title="Lấy đúng Thứ 7 cuối tuần của Ngày soạn (tiện khi ký gộp cả 2 tuần ở Tuần 1)"
                    >
                      <span>📌</span>
                      <span>T7 cuối tuần soạn</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        updateReflection('signingDateMode', 'custom');
                        updateReflection('autoSigningDate', false);
                        if (!reflectionSettings.customSigningDate) {
                          updateReflection('customSigningDate', format(new Date(), 'yyyy-MM-dd'));
                        }
                      }}
                      className={cn(
                        "py-1.5 px-2 rounded-md text-[11px] font-semibold transition-all flex items-center justify-center gap-1",
                        activeSigningMode === 'custom'
                          ? "bg-white text-primary shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      )}
                    >
                      <span>📅</span>
                      <span>Tự chọn ngày</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        updateReflection('signingDateMode', 'blank');
                        updateReflection('autoSigningDate', false);
                      }}
                      className={cn(
                        "py-1.5 px-2 rounded-md text-[11px] font-semibold transition-all flex items-center justify-center gap-1",
                        activeSigningMode === 'blank'
                          ? "bg-white text-primary shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      )}
                    >
                      <span>📝</span>
                      <span>Để trống</span>
                    </button>
                  </div>

                  {/* Detail for Custom Date Picker */}
                  {activeSigningMode === 'custom' && (
                    <div className="space-y-1.5 animate-in fade-in slide-in-from-top-1">
                      <Label className="text-[11px] text-slate-600 font-medium">Chọn ngày ký duyệt theo ý bạn:</Label>
                      <Popover>
                        <PopoverTrigger
                          className={cn(
                            buttonVariants({ variant: "outline" }),
                            "w-full justify-start text-left font-normal text-xs h-8 bg-white border-primary/40 text-slate-800 hover:border-primary"
                          )}
                        >
                          <CalendarIcon className="mr-2 h-3.5 w-3.5 text-primary" />
                          {customSigningDateObj ? (
                            <span className="font-semibold text-primary">{format(customSigningDateObj, 'dd/MM/yyyy')}</span>
                          ) : (
                            <span className="text-muted-foreground">Chọn ngày ký duyệt...</span>
                          )}
                        </PopoverTrigger>
                        <PopoverContent className="w-auto p-0" align="start">
                          <Calendar
                            mode="single"
                            selected={customSigningDateObj}
                            onSelect={(date) => {
                              if (date) {
                                updateReflection('customSigningDate', format(date, 'yyyy-MM-dd'));
                              }
                            }}
                            initialFocus
                            locale={vi}
                          />
                        </PopoverContent>
                      </Popover>
                    </div>
                  )}

                  {activeSigningMode === 'auto' && (
                    <p className="text-[10px] text-slate-500 italic leading-tight">
                      * Tự động tính Thứ 7 ngay trước tuần dạy của từng giáo án (chuẩn CV 5512).
                    </p>
                  )}
                  {activeSigningMode === 'auto_prep_sat' && (
                    <p className="text-[10px] text-slate-500 italic leading-tight">
                      * Ký duyệt vào Thứ 7 của tuần soạn (phù hợp khi ký gộp cả 2 giáo án tuần tới ở Tuần 1).
                    </p>
                  )}

                  {/* Live preview banner */}
                  {files.length <= 1 ? (
                    <div className="flex items-center gap-1.5 text-[11px] bg-amber-50 px-2.5 py-1.5 rounded-lg border border-amber-200/70 text-amber-900">
                      <span className="font-semibold shrink-0">✍️ Sẽ ghi:</span>
                      <span className="font-bold text-amber-800">
                        {reflectionSettings.location || 'Đường Hào'}, {previewSigningDate}
                      </span>
                    </div>
                  ) : (
                    <div className="space-y-1 text-[11px] bg-amber-50/90 p-2.5 rounded-lg border border-amber-200/70 text-amber-900">
                      <div className="font-semibold text-amber-950 flex items-center gap-1.5">
                        <span>✍️ Gộp {files.length} giáo án vào 1 file — chỉ 1 phần ký duyệt ở cuối:</span>
                      </div>
                      <div className="font-bold text-amber-800 pl-1">
                        {reflectionSettings.location || 'Đường Hào'}, {getFileSigningDate(files[0], 0)}
                      </div>
                      <div className="text-[10px] text-amber-700/90 pl-1">
                        (Ngày ký tự động lấy theo <strong>Giáo án số 1</strong>{computedByFile[0]?.weekRangeLabel ? ` — Tuần ${computedByFile[0].weekRangeLabel}` : ''})
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between">
                  <Label htmlFor="show-reflection" className="text-xs">
                    Thêm mục "Rút kinh nghiệm"
                  </Label>
                  <Switch
                    id="show-reflection"
                    checked={reflectionSettings?.showReflection !== false}
                    onCheckedChange={(c) => updateReflection('showReflection', c)}
                  />
                </div>

                {/* Khoảng trống ký tên (GV & Người duyệt) */}
                <div className="space-y-1.5 pt-2 border-t border-amber-200/80">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-semibold text-amber-950 flex items-center gap-1.5">
                      <span>📐</span> Khoảng trống ký tên (GV &amp; Người duyệt):
                    </Label>
                    <span className="text-[10px] text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full font-semibold border border-amber-200">
                      {reflectionSettings.signatureSpace === 'compact' && 'Vừa phải (~3.2 cm)'}
                      {(!reflectionSettings.signatureSpace || reflectionSettings.signatureSpace === 'spacious') && 'Rộng rãi (~4.6 cm)'}
                      {reflectionSettings.signatureSpace === 'extra' && 'Rất rộng (~6.0 cm)'}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 bg-amber-100/60 p-1 rounded-lg border border-amber-200/70">
                    <button
                      type="button"
                      onClick={() => updateReflection('signatureSpace', 'compact')}
                      className={`text-xs py-1.5 px-2 rounded-md font-medium transition-all text-center ${
                        reflectionSettings.signatureSpace === 'compact'
                          ? 'bg-amber-600 text-white shadow-xs font-semibold'
                          : 'text-amber-900 hover:bg-amber-200/60'
                      }`}
                    >
                      Vừa phải <span className="text-[10px] opacity-80 block font-normal">~3.2 cm</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => updateReflection('signatureSpace', 'spacious')}
                      className={`text-xs py-1.5 px-2 rounded-md font-medium transition-all text-center ${
                        (!reflectionSettings.signatureSpace || reflectionSettings.signatureSpace === 'spacious')
                          ? 'bg-amber-600 text-white shadow-xs font-semibold'
                          : 'text-amber-900 hover:bg-amber-200/60'
                      }`}
                    >
                      Rộng rãi <span className="text-[10px] opacity-80 block font-normal">~4.6 cm (Chuẩn)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => updateReflection('signatureSpace', 'extra')}
                      className={`text-xs py-1.5 px-2 rounded-md font-medium transition-all text-center ${
                        reflectionSettings.signatureSpace === 'extra'
                          ? 'bg-amber-600 text-white shadow-xs font-semibold'
                          : 'text-amber-900 hover:bg-amber-200/60'
                      }`}
                    >
                      Rất rộng <span className="text-[10px] opacity-80 block font-normal">~6.0 cm</span>
                    </button>
                  </div>
                  <p className="text-[10px] text-slate-500 italic leading-tight">
                    * Mở rộng đều cả 2 bên (Tổ trưởng ký duyệt &amp; Giáo viên thực hiện), đảm bảo đủ không gian ký tay và đóng dấu.
                  </p>
                </div>
                
                <div className="border-t border-amber-200/80 pt-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="insert-signature" className="text-xs font-semibold text-amber-900">
                      Chèn ảnh chữ ký giáo viên
                    </Label>
                    <div className="flex items-center gap-2">
                      <Button variant="outline" size="sm" className="h-6 text-[10px] px-2 bg-white" onClick={() => setShowSigModal(true)}>
                        <PenTool className="w-3 h-3 mr-1" /> {savedSignatureUrl ? 'Đổi chữ ký' : 'Tạo mới'}
                      </Button>
                      <Switch
                        id="insert-signature"
                        checked={reflectionSettings?.insertSignature === true}
                        onCheckedChange={(c) => updateReflection('insertSignature', c)}
                      />
                    </div>
                  </div>

                  {savedSignatureUrl ? (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between border border-dashed border-amber-300 p-2.5 rounded-lg bg-white shadow-xs">
                        <div 
                          className="h-12 w-32 flex items-center justify-center p-1 rounded bg-slate-50 border border-slate-200"
                          style={{
                            backgroundImage: 'linear-gradient(45deg, #e2e8f0 25%, transparent 25%), linear-gradient(-45deg, #e2e8f0 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e2e8f0 75%), linear-gradient(-45deg, transparent 75%, #e2e8f0 75%)',
                            backgroundSize: '10px 10px',
                            backgroundPosition: '0 0, 0 5px, 5px -5px, -5px 0px'
                          }}
                        >
                          <img src={savedSignatureUrl} className="max-h-full max-w-full object-contain" alt="Chữ ký đã lưu" />
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button 
                            type="button" 
                            variant="outline" 
                            size="sm" 
                            className="h-7 text-[11px] px-2 text-slate-700 bg-white"
                            onClick={() => setShowSigModal(true)}
                          >
                            Ký lại
                          </Button>
                          <Button 
                            type="button" 
                            variant="ghost" 
                            size="sm" 
                            className="h-7 text-[11px] text-red-500 hover:text-red-700"
                            onClick={() => {
                              setSavedSignatureUrl('');
                              localStorage.removeItem('lesson-plan-signature-image');
                              toast.info('Đã xóa chữ ký');
                            }}
                          >
                            Xóa
                          </Button>
                        </div>
                      </div>

                      {/* Quick Sign shortcut right inside signature card */}
                      <Button
                        type="button"
                        onClick={handleQuickSign}
                        disabled={isProcessing}
                        className="w-full h-8 text-xs bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center justify-center gap-1.5 shadow-sm"
                      >
                        <PenTool className="w-3.5 h-3.5" />
                        Ký ngay vào file giáo án đang chọn
                      </Button>
                    </div>
                  ) : (
                    <div className="text-[11px] text-amber-700 bg-amber-100/60 p-2.5 rounded-lg border border-amber-300 flex items-center justify-between">
                      <span>Chưa có ảnh chữ ký lưu sẵn.</span>
                      <Button type="button" variant="outline" size="sm" className="h-6 text-[10px] px-2 ml-2 bg-white" onClick={() => setShowSigModal(true)}>
                        <PenTool className="w-3 h-3 mr-1" /> Tạo / Tải lên ngay
                      </Button>
                    </div>
                  )}
                </div>
              </CardContent>
            )}
          </Card>
        </div>

      </div>
      <SignatureModal 
        open={showSigModal} 
        onOpenChange={setShowSigModal} 
        onSave={(img) => {
          setSavedSignatureUrl(img);
          localStorage.setItem('lesson-plan-signature-image', img);
          updateReflection('insertSignature', true);
        }}
      />
      <SubjectApproversModal 
        open={showApproverModal}
        onOpenChange={setShowApproverModal}
        subjects={subjects}
        currentSubject={selectedSubject}
        onSave={(map) => {
          setSubjectApprovers(map);
          if (selectedSubject) {
            const normSub = selectedSubject.trim().toLowerCase();
            const matchedKey = Object.keys(map).find(k => {
              const normK = k.trim().toLowerCase();
              return normK === normSub || normSub.startsWith(normK) || normK.startsWith(normSub);
            });
            if (matchedKey && map[matchedKey]) {
              const conf = map[matchedKey];
              updateReflection('approverTitle', conf.approverTitle);
              updateReflection('approverName', conf.approverName);
            }
          }
        }}
      />
      <CoffeeModal 
        open={showCoffeeModal} 
        onOpenChange={setShowCoffeeModal} 
      />
    </div>
  );
}
