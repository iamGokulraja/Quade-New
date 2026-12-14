import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertOctagon,
  ArrowRight,
  Calendar,
  Clock,
  Cpu,
  FolderKanban,
  GraduationCap,
  HelpCircle,
  LayoutDashboard,
  ListChecks,
  MessageSquare,
  Play,
  Plus,
  Send,
  Square,
  Sun,
  Wrench,
  X,
} from 'lucide-react';
import DashboardLayout from '../../layouts/DashboardLayout';
import DailyQuoteBanner from '../../components/DailyQuoteBanner';
import LearningCenter from '../../components/LearningCenter';
import AIPlatformHub from '../../components/AIPlatformHub';
import {
  dashboardAPI,
  employeeAPI,
  engineerPhase5API,
  engineerWorkOrderAPI,
  hrWorklogsAPI,
  projectAPI,
  workOrderAPI,
  type EmployeeMyDayTask,
  type EmployeeQuestionRecord,
  type ProjectRecord,
  type WorkOrderRecord,
} from '../../lib/api';

type EngineerTab =
  | 'overview'
  | 'projects'
  | 'work-orders'
  | 'my_day'
  | 'questions'
  | 'learning'
  | 'ai_platform';

function normalizeTab(raw: string | null): EngineerTab {
  const t = (raw || 'overview').toLowerCase();
  if (t === 'projects') return 'projects';
  if (t === 'work-orders' || t === 'work_orders') return 'work-orders';
  if (t === 'my_day' || t === 'my-day') return 'my_day';
  if (t === 'questions') return 'questions';
  if (t === 'learning') return 'learning';
  if (t === 'ai_platform' || t === 'ai') return 'ai_platform';
  return 'overview';
}

export default function EngineerDashboard() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = normalizeTab(searchParams.get('tab'));
  const queryClient = useQueryClient();

  const [timerBusyId, setTimerBusyId] = useState<string | null>(null);
  const [timerError, setTimerError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [quickMorningPlan, setQuickMorningPlan] = useState('');
  const [morningPlanError, setMorningPlanError] = useState<string | null>(null);

  // Employee Dashboard — My Day live ticking timer
  const [myDayBusyId, setMyDayBusyId] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);

  // Employee Dashboard — Technical Questions (RFI / Q&A) modal & thread state
  const [showAskModal, setShowAskModal] = useState(false);
  const [qTitle, setQTitle] = useState('');
  const [qDescription, setQDescription] = useState('');
  const [qProjectId, setQProjectId] = useState('');
  const [qWorkOrderId, setQWorkOrderId] = useState('');
  const [qIsBlocking, setQIsBlocking] = useState(false);
  const [projectWos, setProjectWos] = useState<WorkOrderRecord[]>([]);
  const [selectedQuestion, setSelectedQuestion] = useState<EmployeeQuestionRecord | null>(null);
  const [replyText, setReplyText] = useState('');

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  const setTab = (tab: EngineerTab) => {
    if (tab === 'overview') {
      setSearchParams({});
    } else {
      setSearchParams({ tab });
    }
  };

  const { data: worklogsData, isLoading: loadingWorklogs } = useQuery({
    queryKey: ['hr', 'worklogs', 'my'],
    queryFn: () => hrWorklogsAPI.getMyLogs(),
    staleTime: 15000,
  });
  const canStartWork = Boolean(worklogsData?.today?.morning_plan?.trim());

  const submitMorningPlanMutation = useMutation({
    mutationFn: () => hrWorklogsAPI.submit({ morning_plan: quickMorningPlan.trim() }),
    onSuccess: async () => {
      setMorningPlanError(null);
      setQuickMorningPlan('');
      notify('Morning Plan submitted! Work order timers are now unlocked.');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['hr', 'worklogs'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard', 'engineer'] }),
        queryClient.invalidateQueries({ queryKey: ['engineer', 'work-orders'] }),
      ]);
    },
    onError: (err: Error) => {
      setMorningPlanError(err.message || 'Could not submit Morning Plan.');
    },
  });

  const { data, isLoading, error } = useQuery({
    queryKey: ['dashboard', 'engineer'],
    queryFn: () => dashboardAPI.getEngineer(),
    staleTime: 30000,
  });

  const { data: projectsRes } = useQuery({
    queryKey: ['engineerProjects'],
    queryFn: () => projectAPI.list({ page_size: 100 }),
    staleTime: 30000,
  });
  const projects: ProjectRecord[] = projectsRes?.items ?? [];

  const { data: activeTimerData } = useQuery({
    queryKey: ['engineer', 'active-timer'],
    queryFn: () => engineerWorkOrderAPI.getActiveTimer(),
    staleTime: 30000,
  });

  const { data: phase5WorkOrdersRes } = useQuery({
    queryKey: ['engineer', 'work-orders'],
    queryFn: () => engineerPhase5API.listWorkOrders(false),
    staleTime: 20000,
  });
  const activeAndRejectedWos: WorkOrderRecord[] = phase5WorkOrdersRes?.items ?? [];
  const rejectedWos = activeAndRejectedWos.filter(
    (w) =>
      (w.status || '').toLowerCase().includes('reject') ||
      (w.qc_status || '').toLowerCase().includes('reject')
  );

  // Employee Dashboard data: My Day WBS tasks & Technical Questions
  const { data: myDayTasks = [] } = useQuery<EmployeeMyDayTask[]>({
    queryKey: ['employee', 'my-day'],
    queryFn: () => employeeAPI.getMyDay(),
    staleTime: 20000,
  });

  const { data: questions = [] } = useQuery<EmployeeQuestionRecord[]>({
    queryKey: ['employee', 'questions'],
    queryFn: () => employeeAPI.getMyQuestions(),
    staleTime: 20000,
  });

  const { data: employeeDashData } = useQuery({
    queryKey: ['employee', 'dashboard-kpi'],
    queryFn: () => employeeAPI.getDashboard(),
    staleTime: 30000,
  });

  // Auto-select first project in Ask Question modal
  useEffect(() => {
    if (projects.length > 0 && !qProjectId) {
      setQProjectId(projects[0].id);
    }
  }, [projects, qProjectId]);

  useEffect(() => {
    if (!qProjectId) {
      setProjectWos([]);
      setQWorkOrderId('');
      return;
    }
    workOrderAPI
      .list(qProjectId)
      .then((list) => setProjectWos(list))
      .catch(() => setProjectWos([]));
  }, [qProjectId]);

  // Live ticking seconds counter when any WBS breakdown timer is running in My Day
  const hasRunningMyDayTimer = myDayTasks.some((t) => t.is_timer_running);
  useEffect(() => {
    if (!hasRunningMyDayTimer) {
      setElapsedSeconds(0);
      return;
    }
    const interval = setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [hasRunningMyDayTimer]);

  const formatElapsed = (totalSec: number) => {
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    return [hrs, mins, secs].map((v) => String(v).padStart(2, '0')).join(':');
  };

  const activeWorkOrderId = activeTimerData?.active?.work_order_id || null;

  const handleStartTimer = async (workOrderId: string) => {
    setTimerError(null);
    setTimerBusyId(workOrderId);
    try {
      await engineerWorkOrderAPI.startTimer(workOrderId);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['engineer', 'active-timer'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard', 'engineer'] }),
      ]);
    } catch (err) {
      setTimerError((err as Error).message || 'Could not start timer');
    } finally {
      setTimerBusyId(null);
    }
  };

  const handleStopTimer = async (workOrderId: string) => {
    setTimerError(null);
    setTimerBusyId(workOrderId);
    try {
      await engineerWorkOrderAPI.stopTimer();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['engineer', 'active-timer'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard', 'engineer'] }),
      ]);
    } catch (err) {
      setTimerError((err as Error).message || 'Could not stop timer');
    } finally {
      setTimerBusyId(null);
    }
  };

  const handleToggleMyDayTimer = async (task: EmployeeMyDayTask) => {
    if (!task.is_timer_running && !canStartWork) {
      setTimerError('Submit your Morning Plan first before starting a task timer.');
      return;
    }
    setTimerError(null);
    setMyDayBusyId(task.id);
    try {
      if (task.is_timer_running) {
        const res = await workOrderAPI.stopBreakdownTimer(task.id);
        notify(
          `Stopped timer on "${task.task_name}" — Actual Hours updated to ${res.breakdown_actual_hours.toFixed(2)}h.`
        );
      } else {
        const running = myDayTasks.find((t) => t.is_timer_running);
        if (running) {
          await workOrderAPI.stopBreakdownTimer(running.id);
        }
        await workOrderAPI.startBreakdownTimer(task.id);
        notify(`Started timer on "${task.task_name}" (${task.work_order_code}).`);
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['employee', 'my-day'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard', 'engineer'] }),
      ]);
    } catch (err: any) {
      setTimerError(err?.message || 'Task timer action failed.');
    } finally {
      setMyDayBusyId(null);
    }
  };

  const createQuestionMutation = useMutation({
    mutationFn: () =>
      employeeAPI.createQuestion({
        title: qTitle.trim(),
        description: qDescription.trim() || undefined,
        project_id: qProjectId || null,
        work_order_id: qWorkOrderId || null,
        is_blocking: qIsBlocking,
      }),
    onSuccess: () => {
      setShowAskModal(false);
      setQTitle('');
      setQDescription('');
      setQIsBlocking(false);
      notify('Technical question submitted! Assigned PM / Product Engineer notified.');
      void queryClient.invalidateQueries({ queryKey: ['employee', 'questions'] });
      void queryClient.invalidateQueries({ queryKey: ['employee', 'dashboard-kpi'] });
    },
    onError: (err: Error) => {
      setTimerError(err.message || 'Failed to submit technical question.');
    },
  });

  const replyQuestionMutation = useMutation({
    mutationFn: () => {
      if (!selectedQuestion) throw new Error('No question selected');
      return employeeAPI.replyQuestion(selectedQuestion.id, { message: replyText.trim() });
    },
    onSuccess: (updated) => {
      setSelectedQuestion(updated);
      setReplyText('');
      notify('Reply added to thread.');
      void queryClient.invalidateQueries({ queryKey: ['employee', 'questions'] });
    },
    onError: (err: Error) => {
      setTimerError(err.message || 'Failed to send reply.');
    },
  });

  const rejectedCount = data?.action_required.length ?? 0;
  const openQuestionsCount =
    employeeDashData?.kpi?.open_questions ?? employeeDashData?.open_questions ?? questions.length;
  const pendingQcCount = employeeDashData?.kpi?.pending_qc ?? employeeDashData?.pending_qc ?? 0;

  return (
    <DashboardLayout title="Engineer Workspace">
      <div className="space-y-6">
        {toast && (
          <div className="fixed bottom-20 right-5 z-50 px-4 py-2.5 rounded-lg bg-[#20182b] border border-[#a98ae8] text-xs font-semibold text-white shadow-2xl">
            {toast}
          </div>
        )}

        {/* Daily Motivational Quote */}
        <DailyQuoteBanner />

        {/* Unified Engineer + Employee Feature Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-[#141520] border border-[#25273a] rounded-xl p-2">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {[
              { id: 'overview' as EngineerTab, label: 'Overview', icon: LayoutDashboard },
              { id: 'my_day' as EngineerTab, label: `My Day (${myDayTasks.length})`, icon: Calendar },
              { id: 'questions' as EngineerTab, label: `My Questions (${questions.length})`, icon: HelpCircle },
              { id: 'learning' as EngineerTab, label: 'Learning Center', icon: GraduationCap },
              { id: 'ai_platform' as EngineerTab, label: 'AI Platform', icon: Cpu },
            ].map((tab) => {
              const Icon = tab.icon;
              const isActive =
                activeTab === tab.id ||
                (tab.id === 'overview' && (activeTab === 'projects' || activeTab === 'work-orders'));
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setTab(tab.id)}
                  className={`px-3.5 py-2 rounded-lg font-semibold inline-flex items-center gap-1.5 transition ${
                    isActive
                      ? 'bg-[#a98ae8]/20 text-[#e6dcff] border border-[#a98ae8]/40'
                      : 'text-slate-400 hover:text-white hover:bg-[#1c1e2e] border border-transparent'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => {
              setTab('questions');
              setShowAskModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#a98ae8] hover:bg-[#9775df] text-[#0d0e17] text-xs font-semibold transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Ask Question / RFI</span>
          </button>
        </div>

        {(error || timerError) && (
          <div className="p-4 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 text-xs">
            {timerError || (error as Error).message}
          </div>
        )}

        {/* Phase 13: "Start My Day" Morning Plan Gatekeeper Banner */}
        {!loadingWorklogs && !canStartWork && (
          <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/40 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-300 shrink-0">
                  <Sun className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-amber-200">
                    Please submit your Morning Plan to start working.
                  </div>
                  <div className="text-xs text-amber-300/80">
                    Work order &amp; My Day task timers are locked until your Morning Plan is logged for today.
                  </div>
                </div>
              </div>
              <Link
                to="/dashboard/employee/worklogs"
                className="text-xs font-semibold text-amber-200 hover:text-white underline underline-offset-2"
              >
                Open Daily Worklog
              </Link>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!quickMorningPlan.trim() || submitMorningPlanMutation.isPending) return;
                submitMorningPlanMutation.mutate();
              }}
              className="flex flex-col sm:flex-row gap-2"
            >
              <input
                type="text"
                value={quickMorningPlan}
                onChange={(e) => setQuickMorningPlan(e.target.value)}
                placeholder="What are your top engineering priorities today?"
                className="flex-1 rounded-lg bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
              />
              <button
                type="submit"
                disabled={submitMorningPlanMutation.isPending || !quickMorningPlan.trim()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#a98ae8] hover:bg-[#9a78e0] text-white text-xs font-semibold disabled:opacity-50 shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{submitMorningPlanMutation.isPending ? 'Submitting...' : 'Submit Morning Plan'}</span>
              </button>
            </form>
            {morningPlanError && <div className="text-xs text-red-400">{morningPlanError}</div>}
          </div>
        )}

        {/* TAB: LEARNING CENTER */}
        {activeTab === 'learning' && <LearningCenter />}

        {/* TAB: AI PLATFORM HUB */}
        {activeTab === 'ai_platform' && <AIPlatformHub />}

        {/* TAB: MY DAY (WBS Breakdown Tasks + Live Timers from EmployeeDashboard) */}
        {activeTab === 'my_day' && (
          <div className="bg-[#141520] border border-[#25273a] rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[#25273a] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-[#a98ae8]" />
                <h2 className="text-sm font-semibold text-white">
                  My Day — Daily WBS Breakdown Tasks ({myDayTasks.length})
                </h2>
              </div>
              {hasRunningMyDayTimer && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-mono">
                  <Clock className="w-3.5 h-3.5 animate-pulse" />
                  Live Session: {formatElapsed(elapsedSeconds)}
                </span>
              )}
            </div>

            {myDayTasks.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No WBS breakdown tasks scheduled for today. Check your Assigned Work Orders in Overview.
              </div>
            ) : (
              <div className="divide-y divide-[#25273a]">
                {myDayTasks.map((task) => {
                  const isBusy = myDayBusyId === task.id;
                  return (
                    <div
                      key={task.id}
                      className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#1a1c2b]/60 transition-colors"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-mono text-[#cbb5f5] font-semibold">
                            {task.work_order_code}
                          </span>
                          <span className="text-sm font-medium text-white truncate">
                            {task.task_name}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-[#25273a] text-[10px] text-slate-300">
                            {task.status}
                          </span>
                        </div>
                        <div className="text-xs text-slate-400">
                          {task.work_order_code} · Est {(task.estimated_hours || 0).toFixed(1)}h · Logged{' '}
                          <span className="text-slate-200 font-mono">
                            {(task.actual_hours || 0).toFixed(2)}h
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy || (!task.is_timer_running && !canStartWork)}
                          title={!task.is_timer_running && !canStartWork ? 'Submit Morning Plan first.' : undefined}
                          onClick={() => void handleToggleMyDayTimer(task)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition disabled:opacity-45 ${
                            task.is_timer_running
                              ? 'bg-red-600 hover:bg-red-500 text-white'
                              : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                          }`}
                        >
                          {task.is_timer_running ? (
                            <>
                              <Square className="w-3.5 h-3.5 fill-current" />
                              Stop ({formatElapsed(elapsedSeconds)})
                            </>
                          ) : (
                            <>
                              <Play className="w-3.5 h-3.5 fill-current" />
                              Start Task
                            </>
                          )}
                        </button>
                        <Link
                          to={`/engineer/work-orders/${task.work_order_id}`}
                          className="px-2.5 py-1.5 rounded-lg border border-[#25273a] hover:border-[#a98ae8]/50 text-xs text-slate-300"
                        >
                          Open WO
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB: MY QUESTIONS / TECHNICAL RFI THREADS */}
        {activeTab === 'questions' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2 bg-[#141520] border border-[#25273a] rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-[#25273a] flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <HelpCircle className="w-4 h-4 text-[#a98ae8]" />
                  <h2 className="text-sm font-semibold text-white">
                    My Technical Questions &amp; RFIs ({questions.length})
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAskModal(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#a98ae8] hover:bg-[#9775df] text-[#0d0e17] text-xs font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New Question
                </button>
              </div>
              {questions.length === 0 ? (
                <div className="p-10 text-center text-xs text-slate-400">
                  No technical questions raised yet. Click &ldquo;New Question&rdquo; to ask your PM or Product Engineer.
                </div>
              ) : (
                <div className="divide-y divide-[#25273a]">
                  {questions.map((q) => (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => setSelectedQuestion(q)}
                      className={`w-full text-left px-4 py-3.5 hover:bg-[#1a1c2b] transition-colors ${
                        selectedQuestion?.id === q.id ? 'bg-[#a98ae8]/10 border-l-2 border-l-[#a98ae8]' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-white truncate">{q.title}</span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {q.is_blocking && (
                            <span className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 text-[10px] font-semibold">
                              BLOCKING
                            </span>
                          )}
                          <span className="px-2 py-0.5 rounded bg-[#25273a] text-[10px] text-slate-300">
                            {q.status}
                          </span>
                        </div>
                      </div>
                      {q.description && (
                        <p className="text-xs text-slate-400 mt-1 line-clamp-2">{q.description}</p>
                      )}
                      <div className="mt-2 flex items-center gap-3 text-[11px] text-slate-500">
                        <span className="inline-flex items-center gap-1">
                          <MessageSquare className="w-3 h-3" />
                          {q.messages?.length ?? 0} replies
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Reply Thread Panel */}
            <div className="bg-[#141520] border border-[#25273a] rounded-xl flex flex-col overflow-hidden min-h-[340px]">
              <div className="px-4 py-3 border-b border-[#25273a] flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Discussion Thread
                </span>
                {selectedQuestion && (
                  <button
                    type="button"
                    onClick={() => setSelectedQuestion(null)}
                    className="text-slate-400 hover:text-white"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              {!selectedQuestion ? (
                <div className="flex-1 flex items-center justify-center p-6 text-center text-xs text-slate-500">
                  Select a question on the left to view replies and post updates.
                </div>
              ) : (
                <>
                  <div className="flex-1 overflow-y-auto p-4 space-y-3">
                    <div className="pb-3 border-b border-[#25273a]">
                      <div className="text-sm font-semibold text-white">{selectedQuestion.title}</div>
                      {selectedQuestion.description && (
                        <p className="text-xs text-slate-400 mt-1">{selectedQuestion.description}</p>
                      )}
                    </div>
                    {(selectedQuestion.messages || []).length === 0 ? (
                      <div className="text-xs text-slate-500">No replies yet.</div>
                    ) : (
                      (selectedQuestion.messages || []).map((msg) => (
                        <div
                          key={msg.id}
                          className="p-2.5 rounded-lg bg-[#0d0e17] border border-[#25273a] text-xs"
                        >
                          <div className="font-semibold text-[#cbb5f5] mb-0.5">
                            {msg.user_name || 'Team Member'}
                          </div>
                          <div className="text-slate-200 whitespace-pre-wrap">{msg.message}</div>
                        </div>
                      ))
                    )}
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!replyText.trim() || replyQuestionMutation.isPending) return;
                      replyQuestionMutation.mutate();
                    }}
                    className="p-3 border-t border-[#25273a] flex gap-2"
                  >
                    <input
                      type="text"
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder="Write a reply..."
                      className="flex-1 px-3 py-1.5 rounded-lg bg-[#0d0e17] border border-[#25273a] text-xs text-white focus:border-[#a98ae8] focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={!replyText.trim() || replyQuestionMutation.isPending}
                      className="px-3 py-1.5 rounded-lg bg-[#a98ae8] hover:bg-[#9775df] disabled:opacity-40 text-[#0d0e17] text-xs font-semibold"
                    >
                      <Send className="w-3.5 h-3.5" />
                    </button>
                  </form>
                </>
              )}
            </div>
          </div>
        )}

        {/* OVERVIEW / PROJECTS / WORK-ORDERS */}
        {(activeTab === 'overview' || activeTab === 'projects' || activeTab === 'work-orders') && (
          <>
            {/* QC Rejection Alert Banner */}
            {!isLoading && rejectedCount > 0 && data && (
              <Link
                to={`/projects/${data.action_required[0].project_id}/work-orders/${data.action_required[0].id}`}
                className="block p-4 rounded-lg bg-red-500/10 border border-red-500/40 hover:bg-red-500/15 transition-colors"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <AlertOctagon className="w-5 h-5 text-red-400 shrink-0" />
                    <div>
                      <div className="text-sm font-semibold text-red-300">
                        You have {rejectedCount} rejected drawing{rejectedCount === 1 ? '' : 's'}. Click to fix.
                      </div>
                      <div className="text-xs text-red-400/90 mt-0.5">
                        Latest rejection: {data.action_required[0].code} — {data.action_required[0].qc_notes}
                      </div>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-red-300 shrink-0" />
                </div>
              </Link>
            )}

            {/* KPI Summary Row (Combined Engineer + Employee KPIs) */}
            {isLoading || !data ? (
              <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div
                    key={i}
                    className="bg-[#141520] border border-slate-800 rounded-lg p-4 animate-pulse space-y-3"
                  >
                    <div className="h-3 w-24 bg-slate-800 rounded" />
                    <div className="h-7 w-16 bg-slate-800 rounded" />
                  </div>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
                <div className="bg-[#141520] border border-slate-800 rounded-lg p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-slate-400 uppercase tracking-wider font-medium">
                      Tasks Today
                    </span>
                    <ListChecks className="w-4 h-4 text-indigo-400" />
                  </div>
                  <div className="mt-2 text-2xl font-semibold tracking-tight text-white">
                    {data.my_tasks_today}
                  </div>
                </div>

                <div className="bg-[#141520] border border-slate-800 rounded-lg p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-slate-400 uppercase tracking-wider font-medium">
                      Hours Logged
                    </span>
                    <Clock className="w-4 h-4 text-emerald-400" />
                  </div>
                  <div className="mt-2 text-2xl font-semibold tracking-tight text-white">
                    {data.my_hours_logged.toFixed(1)}h
                  </div>
                </div>

                <div className="bg-[#141520] border border-slate-800 rounded-lg p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-slate-400 uppercase tracking-wider font-medium">
                      Pending QC
                    </span>
                    <Wrench className="w-4 h-4 text-amber-400" />
                  </div>
                  <div className="mt-2 text-2xl font-semibold tracking-tight text-amber-300">
                    {pendingQcCount}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setTab('questions')}
                  className="text-left bg-[#141520] border border-slate-800 hover:border-[#a98ae8]/50 rounded-lg p-4 transition-colors"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-slate-400 uppercase tracking-wider font-medium">
                      Open Questions
                    </span>
                    <HelpCircle className="w-4 h-4 text-[#a98ae8]" />
                  </div>
                  <div className="mt-2 text-2xl font-semibold tracking-tight text-[#cbb5f5]">
                    {openQuestionsCount}
                  </div>
                </button>

                <div className="bg-[#141520] border border-slate-800 rounded-lg p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-slate-400 uppercase tracking-wider font-medium">
                      Rejected Tasks
                    </span>
                    <AlertOctagon className="w-4 h-4 text-red-400" />
                  </div>
                  <div
                    className={`mt-2 text-2xl font-semibold tracking-tight ${
                      rejectedCount > 0 ? 'text-red-400' : 'text-emerald-400'
                    }`}
                  >
                    {rejectedCount}
                  </div>
                </div>
              </div>
            )}

            {/* Assigned Projects */}
            {(activeTab === 'projects' || activeTab === 'overview') && (
              <div className="bg-[#141520] border border-slate-800 rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <FolderKanban className="w-4 h-4 text-indigo-400" />
                    <h2 className="text-sm font-semibold text-white">
                      Assigned Projects ({projects.length})
                    </h2>
                  </div>
                  <span className="text-xs text-slate-400">Click any project to open workspace</span>
                </div>
                {projects.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400">
                    No projects assigned to your account yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#101116] text-slate-400 border-b border-slate-800">
                        <tr>
                          <th className="p-3">Project</th>
                          <th className="p-3">Client</th>
                          <th className="p-3">Stage</th>
                          <th className="p-3 text-right">Workspace</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800">
                        {projects.map((p) => (
                          <tr
                            key={p.id}
                            onClick={() => navigate(`/projects/${p.id}/workspace`)}
                            className="hover:bg-slate-800/40 cursor-pointer transition-colors"
                          >
                            <td className="p-3">
                              <span className="font-mono text-indigo-400 mr-2">{p.project_number}</span>
                              <span className="font-medium text-white">{p.name}</span>
                            </td>
                            <td className="p-3 text-slate-300">{p.customer_name || 'Client'}</td>
                            <td className="p-3">
                              <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-200 border border-slate-700 text-[11px]">
                                {p.workflow_state || p.status}
                              </span>
                            </td>
                            <td className="p-3 text-right">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  navigate(`/projects/${p.id}/workspace`);
                                }}
                                className="px-2.5 py-1 rounded bg-indigo-600/20 hover:bg-indigo-600 text-indigo-300 hover:text-white text-xs font-medium"
                              >
                                Open Workspace
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* Today's Focus List with Start Timer */}
            {activeTab !== 'projects' && (
              <div className="bg-[#141520] border border-slate-800 rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Wrench className="w-4 h-4 text-indigo-400" />
                    <h2 className="text-sm font-semibold text-white">Today&apos;s Focus List</h2>
                  </div>
                  <span className="text-xs text-slate-400">
                    {data?.today_tasks.length ?? 0} assigned item{(data?.today_tasks.length ?? 0) === 1 ? '' : 's'}
                  </span>
                </div>

                {isLoading || !data ? (
                  <div className="p-4 space-y-2 animate-pulse">
                    {Array.from({ length: 4 }).map((_, i) => (
                      <div key={i} className="h-11 bg-slate-800/60 rounded" />
                    ))}
                  </div>
                ) : data.today_tasks.length === 0 && activeAndRejectedWos.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400">
                    No pending engineering tasks assigned to you right now.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-800">
                    {rejectedWos.map((wo) => (
                      <div
                        key={`rej-${wo.id}`}
                        className="px-4 py-3.5 bg-red-500/10 border-l-4 border-l-red-500 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="px-2 py-0.5 rounded bg-red-600 text-white text-[10px] font-semibold uppercase">
                              Rejected by QC
                            </span>
                            <Link
                              to={`/engineer/work-orders/${wo.id}`}
                              className="text-xs font-mono text-red-300 font-semibold hover:underline"
                            >
                              {wo.code || wo.wo_number}
                            </Link>
                            <span className="text-xs font-medium text-white truncate">
                              {wo.room_name || wo.description || wo.scope}
                            </span>
                          </div>
                          <div className="text-xs text-red-300/90 flex items-center gap-1.5">
                            <AlertOctagon className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              QC Rejection Notes: {wo.qc_notes || 'Revision required — open workspace to fix and resubmit.'}
                            </span>
                          </div>
                        </div>
                        <Link
                          to={`/engineer/work-orders/${wo.id}`}
                          className="px-3 py-1.5 rounded bg-red-600 hover:bg-red-500 text-white text-xs font-medium inline-flex items-center gap-1.5 shrink-0"
                        >
                          <span>Fix &amp; Resubmit</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </Link>
                      </div>
                    ))}

                    {data.today_tasks.map((task) => {
                      const isRunning = activeWorkOrderId === task.work_order_id;
                      const isBusy = timerBusyId === task.work_order_id;
                      const isTaskRejected = (task.status || '').toLowerCase().includes('reject');
                      return (
                        <div
                          key={task.id}
                          className={`px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                            isTaskRejected ? 'bg-red-500/5 hover:bg-red-500/10' : 'hover:bg-slate-800/40'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <Link
                                to={`/engineer/work-orders/${task.work_order_id}`}
                                className={`text-xs font-mono hover:underline ${
                                  isTaskRejected ? 'text-red-400 font-semibold' : 'text-indigo-400'
                                }`}
                              >
                                {task.code}
                              </Link>
                              <span className="text-xs font-medium text-white truncate">{task.title}</span>
                            </div>
                            <div className="text-[11px] text-slate-400 mt-0.5">
                              {task.room_name || 'Millwork Scope'} · Est {task.estimated_hours.toFixed(1)}h · Logged{' '}
                              {task.actual_hours.toFixed(1)}h · Status: {task.status}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {isRunning ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleStopTimer(task.work_order_id)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-red-600 hover:bg-red-500 text-white text-xs font-medium transition-colors disabled:opacity-50"
                              >
                                <Square className="w-3.5 h-3.5 fill-current" />
                                Stop Timer
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy || !canStartWork}
                                title={!canStartWork ? 'Submit Morning Plan first.' : 'Start Timer'}
                                onClick={() => handleStartTimer(task.work_order_id)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                <Play className="w-3.5 h-3.5 fill-current" />
                                Start Timer
                              </button>
                            )}
                            <Link
                              to={`/engineer/work-orders/${task.work_order_id}`}
                              className="px-2.5 py-1.5 rounded border border-slate-700 hover:border-slate-600 text-slate-300 text-xs font-medium"
                            >
                              Open 6-Tab Workspace
                            </Link>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {/* Ask Technical Question Modal */}
        {showAskModal && (
          <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-lg bg-[#141520] border border-[#25273a] rounded-2xl shadow-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#25273a] flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                  <HelpCircle className="w-4 h-4 text-[#a98ae8]" />
                  Ask Technical Question / Raise RFI
                </h3>
                <button
                  type="button"
                  onClick={() => setShowAskModal(false)}
                  className="text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!qTitle.trim() || createQuestionMutation.isPending) return;
                  createQuestionMutation.mutate();
                }}
                className="p-5 space-y-4 text-xs"
              >
                <div>
                  <label className="block text-slate-400 mb-1">Question Title *</label>
                  <input
                    type="text"
                    required
                    value={qTitle}
                    onChange={(e) => setQTitle(e.target.value)}
                    placeholder="e.g., Clarify reception desk veneer finish thickness"
                    className="w-full px-3 py-2 rounded-lg bg-[#0d0e17] border border-[#25273a] text-white focus:border-[#a98ae8] focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-400 mb-1">Project</label>
                    <select
                      value={qProjectId}
                      onChange={(e) => setQProjectId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#0d0e17] border border-[#25273a] text-slate-200"
                    >
                      <option value="">General</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.project_number} — {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1">Work Order (Optional)</label>
                    <select
                      value={qWorkOrderId}
                      onChange={(e) => setQWorkOrderId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#0d0e17] border border-[#25273a] text-slate-200"
                    >
                      <option value="">None</option>
                      {projectWos.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.code || w.wo_number} — {w.room_name || w.scope}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Details / Drawing Reference</label>
                  <textarea
                    rows={3}
                    value={qDescription}
                    onChange={(e) => setQDescription(e.target.value)}
                    placeholder="Include sheet number, dimension conflict, or spec note..."
                    className="w-full px-3 py-2 rounded-lg bg-[#0d0e17] border border-[#25273a] text-white focus:border-[#a98ae8] focus:outline-none"
                  />
                </div>
                <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={qIsBlocking}
                    onChange={(e) => setQIsBlocking(e.target.checked)}
                    className="rounded border-[#25273a]"
                  />
                  <span>Mark as Blocking (urgently notifies PM / Product Engineer)</span>
                </label>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowAskModal(false)}
                    className="px-4 py-2 rounded-lg border border-[#25273a] text-slate-300 hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={!qTitle.trim() || createQuestionMutation.isPending}
                    className="px-4 py-2 rounded-lg bg-[#a98ae8] hover:bg-[#9775df] text-[#0d0e17] font-semibold disabled:opacity-40"
                  >
                    {createQuestionMutation.isPending ? 'Submitting...' : 'Submit Question'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
