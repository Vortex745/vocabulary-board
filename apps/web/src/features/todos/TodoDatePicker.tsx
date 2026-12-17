import { useState } from "react";
import { Button, Calendar, IconButton, Popover } from "@sakaniui/react";
import {
  IconCalendar,
  IconChevronLeft,
  IconChevronRight,
} from "@sakaniui/react/icons";
import {
  formatLocalTodoDate,
  formatTodoDueDateLabel,
  parseLocalTodoDate,
} from "../../lib/todo-helpers";

const WEEKDAY_LABELS = ["日", "一", "二", "三", "四", "五", "六"];

function LocalizedCalendar({
  value,
  onSelect,
}: {
  value: string | null;
  onSelect: (date: Date) => void;
}) {
  const [viewMonth, setViewMonth] = useState(() => {
    const base = value ? parseLocalTodoDate(value) : new Date();
    return new Date(base.getFullYear(), base.getMonth(), 1);
  });
  const shiftMonth = (delta: number) => {
    setViewMonth(
      (prev) => new Date(prev.getFullYear(), prev.getMonth() + delta, 1),
    );
  };
  const selectedDate = value ? parseLocalTodoDate(value) : undefined;
  const monthKey = `${viewMonth.getFullYear()}-${viewMonth.getMonth()}`;

  return (
    <div className="relative w-fit">
      <Calendar
        key={monthKey}
        className="app-todo-calendar"
        mode="single"
        value={selectedDate}
        defaultMonth={viewMonth}
        onChange={onSelect}
      />
      <div className="pointer-events-none absolute inset-x-inset-md top-inset-md flex h-7 items-center justify-between">
        <IconButton
          icon={IconChevronLeft}
          variant="ghost"
          size="sm"
          aria-label="上个月"
          className="pointer-events-auto"
          onClick={() => shiftMonth(-1)}
        />
        <span
          className="text-sm font-semibold text-foreground"
          aria-live="polite"
        >
          {viewMonth.getFullYear()}年{viewMonth.getMonth() + 1}月
        </span>
        <IconButton
          icon={IconChevronRight}
          variant="ghost"
          size="sm"
          aria-label="下个月"
          className="pointer-events-auto"
          onClick={() => shiftMonth(1)}
        />
      </div>
      <div
        className="pointer-events-none absolute inset-x-inset-md top-inset-3xl grid h-6 grid-cols-7"
        aria-hidden="true"
      >
        {WEEKDAY_LABELS.map((label) => (
          <span
            key={label}
            className="inline-flex items-center justify-center text-xs font-medium text-muted-foreground"
          >
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}

export interface TodoDatePickerProps {
  value: string | null;
  onChange: (next: string | null) => void;
  disabled?: boolean;
}

export function TodoDatePicker({
  value,
  onChange,
  disabled = false,
}: TodoDatePickerProps) {
  const [resetKey, setResetKey] = useState(0);
  const selectDate = (next: string | null) => {
    onChange(next);
    setResetKey((prev) => prev + 1);
  };

  return (
    <Popover
      key={resetKey}
      placement="bottom-start"
      actions={
        value ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => selectDate(null)}
          >
            清除日期
          </Button>
        ) : null
      }
      trigger={
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={disabled}
          leftIcon={<IconCalendar size={16} />}
          aria-label={value ? `日期：${value}` : "设置日期"}
        >
          {value ? formatTodoDueDateLabel(value) : "设置日期"}
        </Button>
      }
    >
      <LocalizedCalendar
        value={value}
        onSelect={(date) => selectDate(formatLocalTodoDate(date))}
      />
    </Popover>
  );
}
