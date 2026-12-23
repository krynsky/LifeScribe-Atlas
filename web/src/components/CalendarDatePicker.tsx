import { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Clock } from 'lucide-react';
import { shiftIsoDate } from '../lib/mapLayers';

const MONTHS_FULL = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

type PickerView = 'days' | 'months' | 'years';

export interface CalendarDateValue {
  mode: 'day' | 'range';
  dateFrom: string;
  dateTo: string;
  timeFrom: string;
  timeTo: string;
}

interface Props {
  mode: 'day' | 'range';
  dateFrom: string;
  dateTo: string;
  timeFrom?: string;
  timeTo?: string;
  onChange: (next: CalendarDateValue) => void;
  showStepButtons?: boolean;
  enableTime?: boolean;
  allowClear?: boolean;
  onClear?: () => void;
  popoverAlign?: 'left' | 'right';
}

function parseIsoDay(iso: string): { year: number; month: number; day: number } | null {
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  return { year: parts[0], month: parts[1] - 1, day: parts[2] };
}

function toIsoDay(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function formatDisplayDate(iso: string): string {
  const p = parseIsoDay(iso);
  if (!p) return '';
  return `${String(p.month + 1).padStart(2, '0')}/${String(p.day).padStart(2, '0')}/${p.year}`;
}

function formatHHMM12(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return '';
  const ampm = h >= 12 ? 'pm' : 'am';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
}

function parseHHMM(hhmm: string, fallbackH: number, fallbackM: number): [number, number] {
  if (!hhmm || !hhmm.includes(':')) return [fallbackH, fallbackM];
  const [h, m] = hhmm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return [fallbackH, fallbackM];
  return [Math.max(0, Math.min(23, h)), Math.max(0, Math.min(59, m))];
}

function formatHHMM24(h: number, m: number): string {
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function CalendarDatePicker({
  mode,
  dateFrom,
  dateTo,
  timeFrom = '',
  timeTo = '',
  onChange,
  showStepButtons = true,
  enableTime = true,
  allowClear = false,
  onClear,
  popoverAlign = 'left',
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<PickerView>('days');

  const today = useMemo(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth(), day: now.getDate() };
  }, []);

  // Draft state inside the popover before Apply
  const [draftMode, setDraftMode] = useState<'day' | 'range'>(mode);
  const [draftFrom, setDraftFrom] = useState<string>(dateFrom);
  const [draftTo, setDraftTo] = useState<string>(dateTo || dateFrom);
  const [timeEnabled, setTimeEnabled] = useState<boolean>(Boolean(timeFrom || timeTo));
  const [draftStartH, setDraftStartH] = useState<number>(0);
  const [draftStartM, setDraftStartM] = useState<number>(0);
  const [draftEndH, setDraftEndH] = useState<number>(23);
  const [draftEndM, setDraftEndM] = useState<number>(59);

  // Calendar navigation cursor (year & 0-indexed month)
  const initialParsed = parseIsoDay(dateFrom) || today;
  const [cursorYear, setCursorYear] = useState<number>(initialParsed.year);
  const [cursorMonth, setCursorMonth] = useState<number>(initialParsed.month);
  const [hoverDay, setHoverDay] = useState<string | null>(null);

  // Sync draft when opening popover or when external props change
  useEffect(() => {
    setDraftMode(mode);
    setDraftFrom(dateFrom);
    setDraftTo(dateTo || dateFrom);
    const hasT = enableTime && Boolean(timeFrom || timeTo);
    setTimeEnabled(hasT);
    const [sh, sm] = parseHHMM(timeFrom, 0, 0);
    const [eh, em] = parseHHMM(timeTo, 23, 59);
    setDraftStartH(sh);
    setDraftStartM(sm);
    setDraftEndH(eh);
    setDraftEndM(em);
    const p = parseIsoDay(dateFrom);
    if (p) {
      setCursorYear(p.year);
      setCursorMonth(p.month);
    }
  }, [mode, dateFrom, dateTo, timeFrom, timeTo, open, enableTime]);

  // Close on click outside or Escape
  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Build 42-cell (or 35-cell) calendar grid for cursorYear / cursorMonth
  const calendarCells = useMemo(() => {
    const firstDow = new Date(Date.UTC(cursorYear, cursorMonth, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(cursorYear, cursorMonth + 1, 0)).getUTCDate();
    const daysInPrevMonth = new Date(Date.UTC(cursorYear, cursorMonth, 0)).getUTCDate();

    const cells: { iso: string; day: number; inMonth: boolean }[] = [];
    // Leading days from previous month
    const prevYear = cursorMonth === 0 ? cursorYear - 1 : cursorYear;
    const prevMonth = cursorMonth === 0 ? 11 : cursorMonth - 1;
    for (let i = firstDow - 1; i >= 0; i--) {
      const d = daysInPrevMonth - i;
      cells.push({ iso: toIsoDay(prevYear, prevMonth, d), day: d, inMonth: false });
    }
    // Current month days
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({ iso: toIsoDay(cursorYear, cursorMonth, d), day: d, inMonth: true });
    }
    // Trailing days from next month to fill full weeks
    const nextYear = cursorMonth === 11 ? cursorYear + 1 : cursorYear;
    const nextMonth = cursorMonth === 11 ? 0 : cursorMonth + 1;
    const totalNeeded = cells.length <= 35 ? 35 : 42;
    let nextD = 1;
    while (cells.length < totalNeeded) {
      cells.push({ iso: toIsoDay(nextYear, nextMonth, nextD), day: nextD, inMonth: false });
      nextD++;
    }
    return cells;
  }, [cursorYear, cursorMonth]);

  // 12-year block for Years view
  const yearGridStart = Math.floor(cursorYear / 12) * 12;
  const yearGrid = useMemo(
    () => Array.from({ length: 12 }, (_, idx) => yearGridStart + idx),
    [yearGridStart],
  );

  const commit = (
    nextMode: 'day' | 'range',
    nextFrom: string,
    nextTo: string,
    nextTimeEnabled: boolean,
    sH = draftStartH,
    sM = draftStartM,
    eH = draftEndH,
    eM = draftEndM,
  ) => {
    const resolvedTo = nextMode === 'day' ? nextFrom : nextTo || nextFrom;
    const useTime = enableTime && nextTimeEnabled;
    onChange({
      mode: nextMode,
      dateFrom: nextFrom,
      dateTo: resolvedTo,
      timeFrom: useTime ? formatHHMM24(sH, sM) : '',
      timeTo: useTime ? formatHHMM24(eH, eM) : '',
    });
  };

  const handleDayClick = (iso: string) => {
    const p = parseIsoDay(iso);
    if (p) {
      setCursorYear(p.year);
      setCursorMonth(p.month);
    }

    if (draftMode === 'day') {
      setDraftFrom(iso);
      setDraftTo(iso);
      // If time sliders aren't open, apply & close immediately for snappy single-day selection
      if (!timeEnabled) {
        commit('day', iso, iso, false);
        setOpen(false);
      }
      return;
    }

    // Range selection: 1st click starts new range, 2nd click completes it
    if (!draftFrom || (draftFrom && draftTo && draftFrom !== draftTo)) {
      setDraftFrom(iso);
      setDraftTo('');
    } else if (iso < draftFrom) {
      setDraftTo(draftFrom);
      setDraftFrom(iso);
    } else {
      setDraftTo(iso);
    }
  };

  const handlePrevNav = () => {
    if (view === 'days') {
      if (cursorMonth === 0) {
        setCursorYear((y) => y - 1);
        setCursorMonth(11);
      } else {
        setCursorMonth((m) => m - 1);
      }
    } else if (view === 'months') {
      setCursorYear((y) => y - 1);
    } else {
      setCursorYear((y) => y - 12);
    }
  };

  const handleNextNav = () => {
    if (view === 'days') {
      if (cursorMonth === 11) {
        setCursorYear((y) => y + 1);
        setCursorMonth(0);
      } else {
        setCursorMonth((m) => m + 1);
      }
    } else if (view === 'months') {
      setCursorYear((y) => y + 1);
    } else {
      setCursorYear((y) => y + 12);
    }
  };

  const handleHeaderTitleClick = () => {
    if (view === 'days') setView('months');
    else if (view === 'months') setView('years');
  };

  const displayLabel = useMemo(() => {
    if (!dateFrom) return 'Select date...';
    const fStr = formatDisplayDate(dateFrom);
    const tFromStr = timeFrom ? ` ${formatHHMM12(timeFrom)}` : '';
    const tToStr = timeTo ? ` ${formatHHMM12(timeTo)}` : '';
    if (mode === 'range' && dateTo && dateTo !== dateFrom) {
      return `${fStr}${tFromStr} – ${formatDisplayDate(dateTo)}${tToStr}`;
    }
    if (timeFrom || timeTo) {
      return `${fStr}${tFromStr}${timeTo ? ` – ${formatHHMM12(timeTo)}` : ''}`;
    }
    return fStr;
  }, [mode, dateFrom, dateTo, timeFrom, timeTo]);

  const effectiveRangeEnd = draftMode === 'range' ? draftTo || hoverDay || draftFrom : draftFrom;
  const rangeMin = draftFrom && effectiveRangeEnd ? (draftFrom <= effectiveRangeEnd ? draftFrom : effectiveRangeEnd) : draftFrom;
  const rangeMax = draftFrom && effectiveRangeEnd ? (draftFrom <= effectiveRangeEnd ? effectiveRangeEnd : draftFrom) : draftFrom;

  const selectedParsed = parseIsoDay(draftFrom);

  return (
    <div ref={containerRef} className="relative inline-flex items-center gap-1.5">
      {showStepButtons && mode === 'day' && Boolean(dateFrom) && (
        <button
          type="button"
          onClick={() => dateFrom && commit('day', shiftIsoDate(dateFrom, -1), shiftIsoDate(dateFrom, -1), Boolean(timeFrom || timeTo))}
          className="rounded-lg border border-stone-200 bg-stone-50 p-1.5 text-stone-600 hover:bg-stone-100"
          title="Previous day"
          aria-label="Previous day"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
      )}

      <button
        type="button"
        onClick={() => {
          setView('days');
          setOpen((v) => !v);
        }}
        className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 font-mono text-xs transition ${
          open
            ? 'border-sky-400 bg-white text-stone-900 ring-2 ring-sky-100'
            : 'border-stone-200 bg-stone-50/70 text-stone-800 hover:border-stone-300 hover:bg-white'
        }`}
        aria-expanded={open}
        aria-label="Open calendar date picker"
      >
        <Calendar className="h-3.5 w-3.5 text-teal-700" />
        <span>{displayLabel}</span>
      </button>

      {showStepButtons && mode === 'day' && Boolean(dateFrom) && (
        <button
          type="button"
          onClick={() => dateFrom && commit('day', shiftIsoDate(dateFrom, 1), shiftIsoDate(dateFrom, 1), Boolean(timeFrom || timeTo))}
          className="rounded-lg border border-stone-200 bg-stone-50 p-1.5 text-stone-600 hover:bg-stone-100"
          title="Next day"
          aria-label="Next day"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      )}

      {/* Popout Calendar Card */}
      {open && (
        <div
          className={`absolute top-full z-[600] mt-2 w-[280px] select-none rounded-xl border border-stone-200 bg-white shadow-xl ${
            popoverAlign === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {/* Pointer triangle */}
          <div
            className={`absolute -top-1.5 h-3 w-3 rotate-45 border-l border-t border-stone-200 bg-white ${
              popoverAlign === 'right' ? 'right-6' : 'left-6'
            }`}
          />

          {/* Header Navigation */}
          <div className="flex items-center justify-between border-b border-stone-100 px-3 py-2.5">
            <button
              type="button"
              onClick={handlePrevNav}
              className="rounded-md p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
              aria-label="Previous"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={handleHeaderTitleClick}
              disabled={view === 'years'}
              className={`rounded-md px-2 py-0.5 text-sm transition ${
                view === 'years'
                  ? 'cursor-default font-semibold text-stone-700'
                  : 'hover:bg-stone-100'
              }`}
              title={view === 'days' ? 'Switch to months' : view === 'months' ? 'Switch to years' : undefined}
            >
              {view === 'days' && (
                <>
                  <span className="font-semibold text-stone-800">{MONTHS_FULL[cursorMonth]}</span>{' '}
                  <span className="font-normal text-stone-500">{cursorYear}</span>
                </>
              )}
              {view === 'months' && <span className="font-semibold text-stone-800">{cursorYear}</span>}
              {view === 'years' && (
                <span className="font-semibold text-stone-800">
                  {yearGridStart} – {yearGridStart + 11}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={handleNextNav}
              className="rounded-md p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
              aria-label="Next"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          {/* Body: Days / Months / Years */}
          <div className="p-3">
            {view === 'days' && (
              <>
                <div className="mb-1.5 grid grid-cols-7 text-center text-[11px] font-medium text-amber-500">
                  {WEEKDAYS.map((wd) => (
                    <div key={wd} className="py-0.5">
                      {wd}
                    </div>
                  ))}
                </div>
                <div
                  className="grid grid-cols-7 gap-y-0.5 text-center text-xs"
                  onMouseLeave={() => setHoverDay(null)}
                >
                  {calendarCells.map((cell) => {
                    const isStart = cell.iso === draftFrom;
                    const isEnd = draftMode === 'range' && cell.iso === (draftTo || draftFrom);
                    const isSelected = isStart || isEnd;
                    const isInRange =
                      draftMode === 'range' &&
                      Boolean(rangeMin && rangeMax && cell.iso > rangeMin && cell.iso < rangeMax);
                    const isToday =
                      cell.iso === toIsoDay(today.year, today.month, today.day);

                    return (
                      <button
                        key={cell.iso}
                        type="button"
                        onClick={() => handleDayClick(cell.iso)}
                        onMouseEnter={() => draftMode === 'range' && !draftTo && setHoverDay(cell.iso)}
                        className={`mx-auto flex h-8 w-8 items-center justify-center rounded-md transition ${
                          isSelected
                            ? 'bg-sky-400 font-semibold text-white shadow-2xs hover:bg-sky-500'
                            : isInRange
                              ? 'bg-sky-100 text-sky-900 hover:bg-sky-200'
                              : !cell.inMonth
                                ? 'text-stone-300 hover:bg-stone-50'
                                : isToday
                                  ? 'font-semibold text-sky-500 hover:bg-stone-100'
                                  : 'text-stone-700 hover:bg-stone-100'
                        }`}
                      >
                        {cell.day}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {view === 'months' && (
              <div className="grid grid-cols-3 gap-1.5 py-1 text-center text-xs">
                {MONTHS_SHORT.map((mLabel, mIdx) => {
                  const isSelectedMonth =
                    selectedParsed?.year === cursorYear && selectedParsed?.month === mIdx;
                  const isCurrentMonth = today.year === cursorYear && today.month === mIdx;
                  return (
                    <button
                      key={mLabel}
                      type="button"
                      onClick={() => {
                        setCursorMonth(mIdx);
                        setView('days');
                      }}
                      className={`flex h-11 items-center justify-center rounded-md transition ${
                        isSelectedMonth
                          ? 'bg-sky-400 font-semibold text-white shadow-2xs hover:bg-sky-500'
                          : isCurrentMonth
                            ? 'font-medium text-sky-500 hover:bg-stone-100'
                            : 'text-stone-700 hover:bg-stone-100'
                      }`}
                    >
                      {mLabel}
                    </button>
                  );
                })}
              </div>
            )}

            {view === 'years' && (
              <div className="grid grid-cols-3 gap-1.5 py-1 text-center text-xs">
                {yearGrid.map((yr) => {
                  const isSelectedYear = selectedParsed?.year === yr;
                  const isCurrentYear = today.year === yr;
                  return (
                    <button
                      key={yr}
                      type="button"
                      onClick={() => {
                        setCursorYear(yr);
                        setView('months');
                      }}
                      className={`flex h-11 items-center justify-center rounded-md font-mono transition ${
                        isSelectedYear
                          ? 'bg-sky-400 font-semibold text-white shadow-2xs hover:bg-sky-500'
                          : isCurrentYear
                            ? 'font-medium text-sky-500 hover:bg-stone-100'
                            : 'text-stone-700 hover:bg-stone-100'
                      }`}
                    >
                      {yr}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Optional Time Sliders */}
          {enableTime && timeEnabled && (
            <div className="space-y-2 border-t border-stone-100 px-3 py-2.5 text-[11px]">
              <div className="flex items-center justify-between text-stone-600">
                <span className="inline-flex items-center gap-1 font-medium">
                  <Clock className="h-3 w-3 text-sky-500" />
                  From
                </span>
                <span className="font-mono font-semibold text-stone-800">
                  {formatHHMM12(formatHHMM24(draftStartH, draftStartM))}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="range"
                  min={0}
                  max={23}
                  value={draftStartH}
                  onChange={(e) => setDraftStartH(Number(e.target.value))}
                  className="accent-sky-500"
                  aria-label="Start hour"
                />
                <input
                  type="range"
                  min={0}
                  max={59}
                  value={draftStartM}
                  onChange={(e) => setDraftStartM(Number(e.target.value))}
                  className="accent-sky-500"
                  aria-label="Start minute"
                />
              </div>
              <div className="flex items-center justify-between text-stone-600">
                <span className="inline-flex items-center gap-1 font-medium">
                  <Clock className="h-3 w-3 text-sky-500" />
                  To
                </span>
                <span className="font-mono font-semibold text-stone-800">
                  {formatHHMM12(formatHHMM24(draftEndH, draftEndM))}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="range"
                  min={0}
                  max={23}
                  value={draftEndH}
                  onChange={(e) => setDraftEndH(Number(e.target.value))}
                  className="accent-sky-500"
                  aria-label="End hour"
                />
                <input
                  type="range"
                  min={0}
                  max={59}
                  value={draftEndM}
                  onChange={(e) => setDraftEndM(Number(e.target.value))}
                  className="accent-sky-500"
                  aria-label="End minute"
                />
              </div>
            </div>
          )}

          {/* Footer Action Buttons */}
          <div className="grid grid-cols-2 gap-1.5 border-t border-stone-100 bg-stone-50/70 p-2 text-[11px] font-medium">
            {enableTime && (
              <button
                type="button"
                onClick={() => setTimeEnabled((v) => !v)}
                className={`rounded-md px-2 py-1.5 transition ${
                  timeEnabled
                    ? 'bg-sky-100 text-sky-900 hover:bg-sky-200'
                    : 'text-sky-600 hover:bg-stone-100'
                }`}
              >
                {timeEnabled ? 'Disable time' : 'Enable time'}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const next = draftMode === 'day' ? 'range' : 'day';
                setDraftMode(next);
                if (next === 'day') {
                  setDraftTo(draftFrom);
                } else if (draftFrom && (!draftTo || draftTo === draftFrom)) {
                  setDraftTo(shiftIsoDate(draftFrom, 6));
                }
              }}
              className={`rounded-md px-2 py-1.5 transition ${
                enableTime ? '' : 'col-span-2'
              } ${
                draftMode === 'range'
                  ? 'bg-sky-100 text-sky-900 hover:bg-sky-200'
                  : 'text-sky-600 hover:bg-stone-100'
              }`}
            >
              {draftMode === 'range' ? 'Switch to specific day' : 'Switch to date range'}
            </button>
            <button
              type="button"
              onClick={() => {
                setTimeEnabled(false);
                if (allowClear) {
                  setDraftFrom('');
                  setDraftTo('');
                  onClear?.();
                  setOpen(false);
                  return;
                }
                setDraftMode('day');
                setDraftTo(draftFrom);
                commit('day', draftFrom, draftFrom, false);
                setOpen(false);
              }}
              className="rounded-md px-2 py-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-800"
            >
              {allowClear ? 'Clear (All Time)' : 'Reset'}
            </button>
            <button
              type="button"
              onClick={() => {
                if (draftFrom) {
                  commit(draftMode, draftFrom, draftTo || draftFrom, timeEnabled);
                }
                setOpen(false);
              }}
              className="rounded-md bg-sky-500 px-2 py-1.5 text-white hover:bg-sky-600"
            >
              Apply
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
