import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  Award,
  CheckCircle2,
  Clock,
  RotateCcw,
  Save,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import DashboardLayout from '../../layouts/DashboardLayout';
import { hrKpiAPI, KpiSettingsUpdatePayload } from '../../lib/api';

const DEFAULT_FORM: KpiSettingsUpdatePayload = {
  attendance_weight: 15,
  on_time_weight: 10,
  task_delivery_weight: 30,
  qc_quality_weight: 25,
  ownership_weight: 20,
  late_cutoff_time: '08:30',
  grace_minutes: 0,
  working_days_mode: 'mon_fri',
  worklog_points: 0.5,
  rework_penalty_points: 2.0,
  grade_a_plus_min: 95,
  grade_a_min: 85,
  grade_b_min: 70,
  grade_c_min: 50,
  performance_excellent_min: 90,
  performance_good_min: 75,
  performance_average_min: 60,
  performance_at_risk_min: 40,
};

export function KpiSettingsPanel() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<KpiSettingsUpdatePayload>(DEFAULT_FORM);
  const [banner, setBanner] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const { data: settings, isLoading } = useQuery({
    queryKey: ['hr', 'kpi', 'settings'],
    queryFn: () => hrKpiAPI.getSettings(),
    staleTime: 20_000,
  });

  useEffect(() => {
    if (settings) {
      setForm({
        attendance_weight: settings.attendance_weight,
        on_time_weight: settings.on_time_weight,
        task_delivery_weight: settings.task_delivery_weight,
        qc_quality_weight: settings.qc_quality_weight,
        ownership_weight: settings.ownership_weight,
        late_cutoff_time: settings.late_cutoff_time,
        grace_minutes: settings.grace_minutes,
        working_days_mode: settings.working_days_mode,
        worklog_points: settings.worklog_points,
        rework_penalty_points: settings.rework_penalty_points,
        grade_a_plus_min: settings.grade_a_plus_min,
        grade_a_min: settings.grade_a_min,
        grade_b_min: settings.grade_b_min,
        grade_c_min: settings.grade_c_min,
        performance_excellent_min: settings.performance_excellent_min,
        performance_good_min: settings.performance_good_min,
        performance_average_min: settings.performance_average_min,
        performance_at_risk_min: settings.performance_at_risk_min,
      });
    }
  }, [settings]);

  const totalWeight = Number(
    (
      form.attendance_weight +
      form.on_time_weight +
      form.task_delivery_weight +
      form.qc_quality_weight +
      form.ownership_weight
    ).toFixed(2)
  );
  const weightsValid = Math.abs(totalWeight - 100) < 0.01;
  const gradesValid =
    form.grade_a_plus_min > form.grade_a_min &&
    form.grade_a_min > form.grade_b_min &&
    form.grade_b_min > form.grade_c_min &&
    form.grade_c_min > 0;
  const performanceThresholdsValid =
    form.performance_excellent_min > form.performance_good_min &&
    form.performance_good_min > form.performance_average_min &&
    form.performance_average_min > form.performance_at_risk_min &&
    form.performance_at_risk_min >= 0;

  const saveMutation = useMutation({
    mutationFn: () => hrKpiAPI.updateSettings(form),
    onSuccess: () => {
      setErrorMsg(null);
      setBanner('KPI settings saved. Live KPI Monitoring calculations now use these rules.');
      void queryClient.invalidateQueries({ queryKey: ['hr', 'kpi'] });
    },
    onError: (err: Error) => {
      setBanner(null);
      setErrorMsg(err.message || 'Could not save KPI settings.');
    },
  });

  const resetMutation = useMutation({
    mutationFn: () => hrKpiAPI.resetSettings(),
    onSuccess: (res) => {
      setErrorMsg(null);
      setBanner('KPI settings reset to default values (15 / 10 / 30 / 25 / 20).');
      setForm({
        attendance_weight: res.attendance_weight,
        on_time_weight: res.on_time_weight,
        task_delivery_weight: res.task_delivery_weight,
        qc_quality_weight: res.qc_quality_weight,
        ownership_weight: res.ownership_weight,
        late_cutoff_time: res.late_cutoff_time,
        grace_minutes: res.grace_minutes,
        working_days_mode: res.working_days_mode,
        worklog_points: res.worklog_points,
        rework_penalty_points: res.rework_penalty_points,
        grade_a_plus_min: res.grade_a_plus_min,
        grade_a_min: res.grade_a_min,
        grade_b_min: res.grade_b_min,
        grade_c_min: res.grade_c_min,
        performance_excellent_min: res.performance_excellent_min,
        performance_good_min: res.performance_good_min,
        performance_average_min: res.performance_average_min,
        performance_at_risk_min: res.performance_at_risk_min,
      });
      void queryClient.invalidateQueries({ queryKey: ['hr', 'kpi'] });
    },
    onError: (err: Error) => {
      setErrorMsg(err.message || 'Could not reset KPI settings.');
    },
  });

  const weightFields: Array<{
    key: keyof Pick<
      KpiSettingsUpdatePayload,
      'attendance_weight' | 'on_time_weight' | 'task_delivery_weight' | 'qc_quality_weight' | 'ownership_weight'
    >;
    label: string;
    desc: string;
    accent: string;
  }> = [
    { key: 'attendance_weight', label: 'Attendance', desc: 'Days present vs expected working days', accent: 'accent-violet-500' },
    { key: 'on_time_weight', label: 'On-Time Punctuality', desc: 'Check-ins before late cutoff time (IST)', accent: 'accent-blue-500' },
    { key: 'task_delivery_weight', label: 'Task Delivery', desc: 'Work orders completed on or before deadline', accent: 'accent-cyan-500' },
    { key: 'qc_quality_weight', label: 'QC Quality', desc: 'QC-approved drawings and internal checks', accent: 'accent-emerald-500' },
    { key: 'ownership_weight', label: 'Ownership', desc: 'Daily worklogs, time logged, comments minus rework penalty', accent: 'accent-amber-500' },
  ];

  return (
    <div className="max-w-5xl mx-auto space-y-5">
        {/* Header Action Bar */}
        <div className="bg-[#141520] border border-[#25273a] rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-[#a98ae8]/15 border border-[#a98ae8]/30 flex items-center justify-center text-[#a98ae8]">
              <SlidersHorizontal className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">5-Component KPI Configuration</h2>
              <p className="text-xs text-slate-400">
                Customize weights, punctuality cutoffs, rework penalties, and grade thresholds. Frozen monthly KPI snapshots remain unchanged.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={resetMutation.isPending || saveMutation.isPending}
              onClick={() => resetMutation.mutate()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#101116] border border-[#25273a] hover:border-slate-600 text-xs font-semibold text-slate-300 disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset to Defaults</span>
            </button>
            <button
              type="button"
              disabled={!weightsValid || !gradesValid || !performanceThresholdsValid || saveMutation.isPending || isLoading}
              onClick={() => saveMutation.mutate()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#a98ae8] hover:bg-[#9a78e0] text-white text-xs font-semibold disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saveMutation.isPending ? 'Saving...' : 'Save Settings'}</span>
            </button>
          </div>
        </div>

        {banner && (
          <div className="flex items-center gap-2 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{banner}</span>
          </div>
        )}
        {errorMsg && (
          <div className="flex items-center gap-2 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Section 1: 5-Component Weights */}
        <div className="bg-[#141520] border border-[#25273a] rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#25273a] pb-3">
            <div>
              <h3 className="text-sm font-semibold text-white">1. Component Weights</h3>
              <p className="text-xs text-slate-400">Adjust each KPI pillar. All five weights must total exactly 100%.</p>
            </div>
            <span
              className={`px-3 py-1 rounded-full border text-xs font-mono font-bold ${
                weightsValid
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
              }`}
            >
              Total: {totalWeight} / 100%
            </span>
          </div>

          <div className="space-y-4">
            {weightFields.map((f) => (
              <div key={f.key} className="grid grid-cols-1 md:grid-cols-12 items-center gap-3">
                <div className="md:col-span-4">
                  <div className="text-xs font-semibold text-slate-200">{f.label}</div>
                  <div className="text-[11px] text-slate-500">{f.desc}</div>
                </div>
                <div className="md:col-span-6">
                  <input
                    type="range"
                    min={0}
                    max={60}
                    step={1}
                    value={form[f.key]}
                    onChange={(e) => setForm({ ...form, [f.key]: Number(e.target.value) })}
                    className={`w-full ${f.accent}`}
                  />
                </div>
                <div className="md:col-span-2 flex items-center justify-end gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={0.5}
                    value={form[f.key]}
                    onChange={(e) => setForm({ ...form, [f.key]: Number(e.target.value) || 0 })}
                    className="w-20 rounded-md bg-[#101116] border border-[#25273a] px-2.5 py-1.5 text-right font-mono text-xs text-white focus:outline-none focus:border-[#a98ae8]"
                  />
                  <span className="text-xs text-slate-400">%</span>
                </div>
              </div>
            ))}
          </div>

          {!weightsValid && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              Weights must add up to 100% before saving (currently {totalWeight}%).
            </div>
          )}
        </div>

        {/* Section 2 & 3 Grid: Attendance Rules + Ownership/Rework */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Section 2: Attendance & Punctuality */}
          <div className="bg-[#141520] border border-[#25273a] rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2 border-b border-[#25273a] pb-3">
              <Clock className="w-4 h-4 text-[#a98ae8]" />
              <h3 className="text-sm font-semibold text-white">2. Attendance &amp; Punctuality</h3>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Late Cutoff Time (IST)</label>
                <input
                  type="time"
                  value={form.late_cutoff_time}
                  onChange={(e) => setForm({ ...form, late_cutoff_time: e.target.value })}
                  className="w-full rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-[#a98ae8]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Grace Period (Minutes)</label>
                <input
                  type="number"
                  min={0}
                  max={120}
                  value={form.grace_minutes}
                  onChange={(e) => setForm({ ...form, grace_minutes: Math.max(0, Number(e.target.value) || 0) })}
                  className="w-full rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-[#a98ae8]"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1.5">Working Days Schedule</label>
              <div className="grid grid-cols-2 gap-2">
                {(['mon_fri', 'mon_sat'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setForm({ ...form, working_days_mode: mode })}
                    className={`py-2 px-3 rounded-lg border text-xs font-semibold transition ${
                      form.working_days_mode === mode
                        ? 'bg-[#a98ae8]/20 border-[#a98ae8] text-white'
                        : 'bg-[#101116] border-[#25273a] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {mode === 'mon_fri' ? 'Mon – Fri (5 Days)' : 'Mon – Sat (6 Days)'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Section 3: Ownership & QC Penalty */}
          <div className="bg-[#141520] border border-[#25273a] rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2 border-b border-[#25273a] pb-3">
              <ShieldAlert className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-semibold text-white">3. Ownership &amp; QC Rework Penalty</h3>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Points per Daily Worklog</label>
                <input
                  type="number"
                  min={0}
                  max={10}
                  step={0.1}
                  value={form.worklog_points}
                  onChange={(e) => setForm({ ...form, worklog_points: Math.max(0, Number(e.target.value) || 0) })}
                  className="w-full rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-[#a98ae8]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Penalty per QC Rework</label>
                <input
                  type="number"
                  min={0}
                  max={20}
                  step={0.5}
                  value={form.rework_penalty_points}
                  onChange={(e) =>
                    setForm({ ...form, rework_penalty_points: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-full rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-[#a98ae8]"
                />
              </div>
            </div>

            <p className="text-[11px] text-slate-500 leading-relaxed">
              Each submitted daily worklog earns <strong className="text-slate-300">+{form.worklog_points}</strong> pts toward Ownership, while each QC rejection or failed check deducts <strong className="text-rose-300">-{form.rework_penalty_points}</strong> pts (clamped between 0 and {form.ownership_weight}).
            </p>
          </div>
        </div>

        <div className="bg-[#141520] border border-[#25273a] rounded-xl p-5 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-white">5. Performance Classification</h3>
            <p className="text-xs text-slate-400">Set minimum scores for consistent performance badges across KPI views.</p>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {([
              ['performance_excellent_min', 'Excellent minimum'],
              ['performance_good_min', 'Good minimum'],
              ['performance_average_min', 'Average minimum'],
              ['performance_at_risk_min', 'At Risk minimum'],
            ] as const).map(([key, label]) => (
              <label key={key} className="text-[11px] text-slate-400">
                {label}
                <input type="number" min={0} max={100} value={form[key]}
                  onChange={(e) => setForm({ ...form, [key]: Number(e.target.value) || 0 })}
                  className="mt-1 w-full rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-white font-mono" />
              </label>
            ))}
          </div>
          {!performanceThresholdsValid && <p className="text-xs text-rose-300">Thresholds must descend from Excellent to At Risk.</p>}
          <p className="text-[11px] text-slate-500">Critical Risk applies below the At Risk minimum.</p>
        </div>

        {/* Section 4: Grade Thresholds */}
        <div className="bg-[#141520] border border-[#25273a] rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#25273a] pb-3">
            <div className="flex items-center gap-2">
              <Award className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-white">4. Grade Thresholds (% of 100)</h3>
            </div>
            <div className="flex flex-wrap gap-1.5 text-[10px] font-semibold">
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                A+ ≥ {form.grade_a_plus_min}%
              </span>
              <span className="px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/40">
                A ≥ {form.grade_a_min}%
              </span>
              <span className="px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-300 border border-blue-500/40">
                B ≥ {form.grade_b_min}%
              </span>
              <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40">
                C ≥ {form.grade_c_min}%
              </span>
              <span className="px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/40">
                Needs Review &lt; {form.grade_c_min}%
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[
              { key: 'grade_a_plus_min' as const, label: 'A+ Minimum (%)' },
              { key: 'grade_a_min' as const, label: 'A Minimum (%)' },
              { key: 'grade_b_min' as const, label: 'B Minimum (%)' },
              { key: 'grade_c_min' as const, label: 'C Minimum (%)' },
            ].map((g) => (
              <div key={g.key}>
                <label className="block text-[11px] text-slate-400 mb-1">{g.label}</label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={form[g.key]}
                  onChange={(e) => setForm({ ...form, [g.key]: Number(e.target.value) || 0 })}
                  className="w-full rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-[#a98ae8]"
                />
              </div>
            ))}
          </div>

          {!gradesValid && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              Grade thresholds must be strictly descending: A+ &gt; A &gt; B &gt; C &gt; 0.
            </div>
          )}
        </div>
      </div>
  );
}

export default function KpiSettingsPage() {
  return (
    <DashboardLayout title="KPI Settings & Scoring Rules">
      <KpiSettingsPanel />
    </DashboardLayout>
  );
}
