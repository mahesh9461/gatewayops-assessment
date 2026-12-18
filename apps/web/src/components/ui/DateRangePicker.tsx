import React from 'react';

interface DateRangePickerProps {
  from: string;
  to: string;
  onRangeChange: (from: string, to: string) => void;
}

function toDateTimeLocal(value: string) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) {
    return '';
  }

  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return localDate.toISOString().slice(0, 16);
}

function toIsoDateTime(value: string) {
  return value ? new Date(value).toISOString() : '';
}

export function DateRangePicker({ from, to, onRangeChange }: DateRangePickerProps) {
  return (
    <div className="flex gap-4">
      <input
        type="datetime-local"
        value={toDateTimeLocal(from)}
        onChange={(e) => onRangeChange(toIsoDateTime(e.target.value), to)}
        className="px-3 py-2 bg-slate-700 text-white rounded border border-slate-600"
      />
      <input
        type="datetime-local"
        value={toDateTimeLocal(to)}
        onChange={(e) => onRangeChange(from, toIsoDateTime(e.target.value))}
        className="px-3 py-2 bg-slate-700 text-white rounded border border-slate-600"
      />
    </div>
  );
}
