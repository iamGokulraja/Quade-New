import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calculator, RotateCcw, Save, SlidersHorizontal } from 'lucide-react';
import DashboardLayout from '../../layouts/DashboardLayout';
import { qcFormulaAPI } from '../../lib/api';

const DEFAULT_CATEGORIES = [
  { key: 'rfi_conflict_errors', label: 'RFI / Conflict Errors' },
  { key: 'drawing_mismatch_errors', label: 'Drawing Mismatch Errors' },
  { key: 'repeated_errors', label: 'Repeated Errors' },
  { key: 'arch_drawing_mismatch_errors', label: 'Architectural Drawing Mismatch' },
  { key: 'construction_errors', label: 'Construction / Joinery Errors' },
  { key: 'spec_mismatch_errors', label: 'Spec / Finish Mismatch' },
  { key: 'typical_errors', label: 'Typical Detail Errors' },
];

export default function QCFormulaSettingsPage() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ['qc', 'formula-settings'],
    queryFn: () => qcFormulaAPI.get(),
    staleTime: 30_000,
  });

  const [name, setName] = useState('QUADE QC Formula v1');
  const [basicCats, setBasicCats] = useState<string[]>([
    'rfi_conflict_errors',
    'drawing_mismatch_errors',
  ]);
  const [basicWeight, setBasicWeight] = useState(1);
  const [criticalWeight, setCriticalWeight] = useState(3);
  const [densityMethod, setDensityMethod] = useState('standard');
  const [densityScaleMax, setDensityScaleMax] = useState(4);
  const [decimalPrecision, setDecimalPrecision] = useState(2);
  const [aPlusMax, setAPlusMax] = useState(0.5);
  const [aMax, setAMax] = useState(1.0);
  const [bMax, setBMax] = useState(2.0);
  const [cMax, setCMax] = useState(4.0);
  const [scoreMap, setScoreMap] = useState<Record<string, number>>({
    'A+': 100,
    A: 90,
    B: 75,
    C: 55,
    D: 35,
  });
  const [reason, setReason] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Live preview simulator
  const [previewPages, setPreviewPages] = useState(10);
  const [previewCounts, setPreviewCounts] = useState<Record<string, number>>({
    rfi_conflict_errors: 2,
    drawing_mismatch_errors: 2,
    repeated_errors: 1,
    arch_drawing_mismatch_errors: 1,
    construction_errors: 0,
    spec_mismatch_errors: 0,
    typical_errors: 1,
  });

  useEffect(() => {
    if (!data) return;
    setName(data.name || 'QUADE QC Formula v1');
    setBasicCats(data.basic_categories || []);
    setBasicWeight(data.basic_weight ?? 1);
    setCriticalWeight(data.critical_weight ?? 3);
    setDensityMethod(data.density_method || 'standard');
    setDensityScaleMax(data.density_scale_max ?? 4);
    setDecimalPrecision(data.decimal_precision ?? 2);
    setAPlusMax(data.a_plus_max ?? 0.5);
    setAMax(data.a_max ?? 1.0);
    setBMax(data.b_max ?? 2.0);
    setCMax(data.c_max ?? 4.0);
    setScoreMap(data.grade_score_map || { 'A+': 100, A: 90, B: 75, C: 55, D: 35 });
  }, [data]);

  const categories = data?.error_categories || DEFAULT_CATEGORIES;
  const thresholdsValid = 0 < aPlusMax && aPlusMax < aMax && aMax < bMax && bMax < cMax;

  const previewResult = useMemo(() => {
    let basicTotal = 0;
    let criticalTotal = 0;
    for (const c of categories) {
      const val = Number(previewCounts[c.key] || 0);
      if (basicCats.includes(c.key)) basicTotal += val;
      else criticalTotal += val;
    }
    const weightedErrors = basicTotal * basicWeight + criticalTotal * criticalWeight;
    const pages = Math.max(1, Number(previewPages || 1));
    const density = weightedErrors / pages;
    let grade = 'D';
    if (density <= aPlusMax) grade = 'A+';
    else if (density <= aMax) grade = 'A';
    else if (density <= bMax) grade = 'B';
    else if (density <= cMax) grade = 'C';
    return {
      basicTotal,
      criticalTotal,
      weightedErrors,
      density: density.toFixed(decimalPrecision),
      grade,
      score: scoreMap[grade] ?? 0,
    };
  }, [
    categories,
    previewCounts,
    basicCats,
    basicWeight,
    criticalWeight,
    previewPages,
    aPlusMax,
    aMax,
    bMax,
    cMax,
    decimalPrecision,
    scoreMap,
  ]);

  const saveMutation = useMutation({
    mutationFn: () =>
      qcFormulaAPI.update({
        name,
        basic_categories: basicCats,
        basic_weight: basicWeight,
        critical_weight: criticalWeight,
        density_method: densityMethod,
        density_scale_max: densityScaleMax,
        decimal_precision: decimalPrecision,
        a_plus_max: aPlusMax,
        a_max: aMax,
        b_max: bMax,
        c_max: cMax,
        grade_score_map: scoreMap,
        project_agg_method: data?.project_agg_method || 'equal_average',
        revision_month_rule: data?.revision_month_rule || 'latest_approved',
        reason,
      }),
    onSuccess: () => {
      setReason('');
      setFeedback({ type: 'ok', text: 'QC Formula settings saved successfully.' });
      void queryClient.invalidateQueries({ queryKey: ['qc', 'formula-settings'] });
    },
    onError: (err: any) => {
      setFeedback({ type: 'err', text: err?.message || 'Failed to save QC formula settings.' });
    },
  });

  const resetMutation = useMutation({
    mutationFn: () => qcFormulaAPI.reset(),
    onSuccess: () => {
      setFeedback({ type: 'ok', text: 'QC Formula reset to default values.' });
      void queryClient.invalidateQueries({ queryKey: ['qc', 'formula-settings'] });
    },
    onError: (err: any) => {
      setFeedback({ type: 'err', text: err?.message || 'Failed to reset QC formula.' });
    },
  });

  const toggleBasic = (key: string) => {
    setBasicCats((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  return (
    <DashboardLayout title="QC Formula Settings">
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <SlidersHorizontal className="w-5 h-5 text-[#a98ae8]" />
              QC Grading Formula Settings
            </h2>
            <p className="text-sm text-slate-400 mt-1">
              Configure Basic vs Critical error weights, error-density thresholds, and grade score mapping.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => resetMutation.mutate()}
              disabled={resetMutation.isPending}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#141520] border border-[#25273a] hover:border-slate-600 text-xs font-medium text-slate-300"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Defaults
            </button>
            <button
              type="button"
              disabled={!thresholdsValid || saveMutation.isPending}
              onClick={() => {
                setFeedback(null);
                saveMutation.mutate();
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#a98ae8] hover:bg-[#9775df] disabled:opacity-40 text-[#0d0e17] text-xs font-semibold"
            >
              <Save className="w-3.5 h-3.5" />
              Save Formula
            </button>
          </div>
        </div>

        {feedback && (
          <div
            className={`p-3 rounded-lg text-xs border ${
              feedback.type === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-red-500/10 border-red-500/30 text-red-300'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {isLoading ? (
          <div className="p-10 text-center text-sm text-slate-400">Loading QC formula...</div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left 2 Columns: Formula Configuration */}
            <div className="lg:col-span-2 space-y-5">
              {/* Error Classification & Weights */}
              <div className="bg-[#141520] border border-[#25273a] rounded-xl p-5 space-y-4">
                <h3 className="text-sm font-semibold text-white">1. Error Classification &amp; Weights</h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Formula Name</label>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#0d0e17] border border-[#25273a] text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Basic Error Weight</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      value={basicWeight}
                      onChange={(e) => setBasicWeight(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-lg bg-[#0d0e17] border border-[#25273a] text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Critical Error Weight</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      value={criticalWeight}
                      onChange={(e) => setCriticalWeight(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-lg bg-[#0d0e17] border border-[#25273a] text-sm text-white"
                    />
                  </div>
                </div>

                <div className="space-y-2 pt-2">
                  <div className="text-xs text-slate-400">
                    Click any error category to toggle between <span className="text-sky-400">Basic</span> and{' '}
                    <span className="text-rose-400">Critical</span>:
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {categories.map((c) => {
                      const isBasic = basicCats.includes(c.key);
                      return (
                        <button
                          key={c.key}
                          type="button"
                          onClick={() => toggleBasic(c.key)}
                          className={`flex items-center justify-between px-3 py-2 rounded-lg border text-xs transition-colors ${
                            isBasic
                              ? 'bg-sky-500/10 border-sky-500/30 text-sky-200'
                              : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                          }`}
                        >
                          <span>{c.label}</span>
                          <span className="font-semibold uppercase text-[10px]">
                            {isBasic ? `Basic (${basicWeight}x)` : `Critical (${criticalWeight}x)`}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Density Thresholds */}
              <div className="bg-[#141520] border border-[#25273a] rounded-xl p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white">2. Error-Density Grade Thresholds</h3>
                  {!thresholdsValid && (
                    <span className="text-xs text-red-400">Must be strictly increasing (A+ &lt; A &lt; B &lt; C)</span>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {[
                    { label: 'A+ Max Density', val: aPlusMax, set: setAPlusMax },
                    { label: 'A Max Density', val: aMax, set: setAMax },
                    { label: 'B Max Density', val: bMax, set: setBMax },
                    { label: 'C Max Density', val: cMax, set: setCMax },
                  ].map((f) => (
                    <div key={f.label}>
                      <label className="block text-xs text-slate-400 mb-1">{f.label}</label>
                      <input
                        type="number"
                        step="0.1"
                        value={f.val}
                        onChange={(e) => f.set(Number(e.target.value))}
                        className="w-full px-3 py-2 rounded-lg bg-[#0d0e17] border border-[#25273a] text-sm text-white"
                      />
                    </div>
                  ))}
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Change Reason (Audit Log)</label>
                  <input
                    type="text"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Optional note explaining why thresholds or weights were adjusted..."
                    className="w-full px-3 py-2 rounded-lg bg-[#0d0e17] border border-[#25273a] text-sm text-white"
                  />
                </div>
              </div>
            </div>

            {/* Right Column: Live Calculator Preview */}
            <div className="bg-[#141520] border border-[#25273a] rounded-xl p-5 space-y-4 h-fit">
              <div className="flex items-center gap-2">
                <Calculator className="w-4 h-4 text-[#a98ae8]" />
                <h3 className="text-sm font-semibold text-white">Live Grade Simulator</h3>
              </div>

              <div className="p-4 rounded-xl bg-[#0d0e17] border border-[#25273a] text-center space-y-1">
                <div className="text-[11px] uppercase tracking-wider text-slate-400">Simulated Grade</div>
                <div className="text-3xl font-extrabold text-[#a98ae8]">{previewResult.grade}</div>
                <div className="text-xs text-slate-300">
                  Density: <span className="font-mono text-white">{previewResult.density}</span> · Score:{' '}
                  <span className="font-mono text-emerald-400">{previewResult.score}</span>
                </div>
                <div className="text-[11px] text-slate-500">
                  Weighted Errors: {previewResult.weightedErrors} (Basic {previewResult.basicTotal} · Critical{' '}
                  {previewResult.criticalTotal})
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Drawing Sheet Count (Pages)</label>
                <input
                  type="number"
                  min="1"
                  value={previewPages}
                  onChange={(e) => setPreviewPages(Number(e.target.value))}
                  className="w-full px-3 py-1.5 rounded-lg bg-[#0d0e17] border border-[#25273a] text-xs text-white"
                />
              </div>

              <div className="space-y-2">
                {categories.map((c) => (
                  <div key={c.key} className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-300 truncate">{c.label}</span>
                    <input
                      type="number"
                      min="0"
                      value={previewCounts[c.key] ?? 0}
                      onChange={(e) =>
                        setPreviewCounts((prev) => ({
                          ...prev,
                          [c.key]: Number(e.target.value),
                        }))
                      }
                      className="w-16 px-2 py-1 rounded bg-[#0d0e17] border border-[#25273a] text-right text-white"
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
