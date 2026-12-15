import React, { useState } from 'react';
import { Award, CalendarDays, CalendarOff, Download, FileSpreadsheet, ShieldCheck } from 'lucide-react';
import DashboardLayout from '../../layouts/DashboardLayout';
import { hrReportsAPI, type HRReportType } from '../../lib/api';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export default function HRReportsPage() {
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [downloading, setDownloading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleDownload = async (report: HRReportType) => {
    setError(null);
    setDownloading(report);
    try {
      await hrReportsAPI.downloadExcel(report, month, year);
    } catch (err: any) {
      setError(err?.message || 'Could not download Excel report.');
    } finally {
      setDownloading(null);
    }
  };

  const cards: Array<{
    id: HRReportType;
    title: string;
    description: string;
    icon: React.ComponentType<{ className?: string }>;
    accent: string;
  }> = [
    {
      id: 'kpi',
      title: 'KPI Score Report',
      description:
        'Monthly Excel matching Team KPI Scores: Employee, Role, Team, Project, Current KPI, Previous Month, Trend, Performance Status, Last Updated, plus Team Average & Summary.',
      icon: Award,
      accent: 'text-[#a98ae8]',
    },
    {
      id: 'leaves',
      title: 'Monthly Leave Report',
      description:
        'All Approved, Rejected, and Pending leaves for the selected month with Employee, Leave Type, Dates, Days, Status, Approver, plus Total Leaves & Mean Details at the bottom.',
      icon: CalendarOff,
      accent: 'text-amber-400',
    },
    {
      id: 'attendance',
      title: 'Attendance Report',
      description:
        'Monthly Excel with Employee, Email, Role, Days Present, Late Days, Total Hours Logged, Avg Hours/Day, plus Organization Totals & Mean Details at the bottom.',
      icon: CalendarDays,
      accent: 'text-[#36c9c0]',
    },
    {
      id: 'qc-grades',
      title: 'QC Grades Report',
      description:
        'Quality grades per employee with Assigned Work Orders, QC Approved/Total Reviews, Error Counts, QC Score, Letter Grade, and Team Mean Summary.',
      icon: ShieldCheck,
      accent: 'text-emerald-400',
    },
  ];

  return (
    <DashboardLayout title="HR Reports & Excel Exports">
      <div className="space-y-5">
        {/* Period Filter Header */}
        <div className="bg-[#141520] border border-[#25273a] rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-[#a98ae8]/15 border border-[#a98ae8]/30 flex items-center justify-center">
              <FileSpreadsheet className="w-4 h-4 text-[#a98ae8]" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-200">Enterprise HR &amp; Operations Reports</h2>
              <p className="text-xs text-slate-400">
                Export formatted Excel (.xlsx) reports with auto-sized columns and end-of-sheet summary &amp; mean details.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={month}
              onChange={(e) => setMonth(Number(e.target.value))}
              className="rounded-md bg-[#101116] border border-[#25273a] px-3 py-1.5 text-xs text-slate-200"
            >
              {MONTH_NAMES.map((m, idx) => (
                <option key={m} value={idx + 1}>
                  {m}
                </option>
              ))}
            </select>
            <select
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              className="rounded-md bg-[#101116] border border-[#25273a] px-3 py-1.5 text-xs text-slate-200"
            >
              {[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
            {error}
          </div>
        )}

        {/* 4 Excel Report Export Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {cards.map((card) => {
            const Icon = card.icon;
            const busy = downloading === card.id;
            return (
              <div
                key={card.id}
                className="bg-[#141520] border border-[#25273a] rounded-lg p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <Icon className={`w-5 h-5 ${card.accent}`} />
                    <span className="text-[10px] font-mono uppercase text-slate-500 bg-[#101116] border border-[#25273a] px-2 py-0.5 rounded">
                      {MONTH_NAMES[month - 1]} {year} · XLSX
                    </span>
                  </div>
                  <h3 className="text-sm font-semibold text-slate-200">{card.title}</h3>
                  <p className="text-xs text-slate-400 leading-relaxed">{card.description}</p>
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDownload(card.id)}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#a98ae8] hover:bg-[#9a78e0] text-white text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{busy ? 'Generating Excel...' : 'Download Excel (.xlsx)'}</span>
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </DashboardLayout>
  );
}
