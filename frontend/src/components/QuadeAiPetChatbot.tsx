import React, { useState, useRef, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Draggable from 'react-draggable';
import {
  Send,
  Sparkles,
  Minimize2,
  ThumbsUp,
  ThumbsDown,
  AlertTriangle,
  BookOpen,
  FileText,
  GripHorizontal,
  Plus,
  Clock3,
  Languages,
  Paperclip,
  Trash2,
  Copy,
  Check,
  RotateCcw,
  MessageCircle,
  Loader2,
  X,
  ExternalLink,
  FolderKanban,
  ClipboardList,
  User as UserIcon,
  Search,
} from 'lucide-react';
import {
  aiPlatformAPI,
  quadeAssistAPI,
  tokenManager,
  type AICitationItem,
  type AISearchResultItem,
  type AssistantDocumentRecord,
} from '../lib/api';

interface ChatTurn {
  id: string;
  logId?: string;
  sender: 'user' | 'ai';
  text: string;
  model?: string;
  isTechnical?: boolean;
  contextCode?: string | null;
  citations?: AICitationItem[];
  searchResults?: AISearchResultItem[];
  uncertaintyFlagged?: boolean;
  feedbackGiven?: 1 | -1 | null;
  escalatedQuestionId?: string | null;
  timestamp: string;
}

const PROMPTS_EN: Record<string, string[]> = {
  admin: ["Give me today's project overview", 'Which projects are overdue?', 'Spec for Type II cabinets?'],
  project_manager: ['Summarize my project progress', 'What deadlines are coming up?', 'How to pass the 101 QC Checklist?'],
  product_engineer: ['Summarize my project progress', 'Blum soft-close hinge clearances?', 'Show pending QC items'],
  team_lead: ['What should my team focus on today?', 'Show overdue team tasks', 'Countertop overhang bracket rules?'],
  engineer: ['Summarize my open work', 'Spec for Type II cabinets?', 'Blum soft-close hinge clearances?'],
  user: ['Summarize my open work', 'What should I do next?', 'Help me plan today'],
  client: ['Summarize my project progress', 'Is a folder waiting for my review?', 'What is the next project milestone?'],
  hr: ['Give me a daily HR summary', 'How many leaves are pending?', 'Summarize active teams'],
  qc: ['Summarize my review workload', 'What is waiting for QC?', 'How to pass the 101 QC Checklist?'],
};

const PROMPTS_TA: Record<string, string[]> = {
  admin: ['இன்றைய திட்ட நிலையைச் சொல்லுங்கள்', 'தாமதமான திட்டங்கள் எவை?', 'குழுப் பணிச்சுமையைச் சுருக்குங்கள்'],
  project_manager: ['என் திட்ட முன்னேற்றத்தைச் சுருக்குங்கள்', 'அடுத்த காலக்கெடுகள் எவை?', 'யாருக்கு கூடுதல் பணியை வழங்கலாம்?'],
  product_engineer: ['என் திட்ட முன்னேற்றத்தைச் சுருக்குங்கள்', 'அடுத்த காலக்கெடுகள் எவை?', 'QC நிலுவைப் பணிகளைக் காட்டுங்கள்'],
  team_lead: ['இன்று என் குழு எதில் கவனம் செலுத்த வேண்டும்?', 'தாமதமான பணிகளைக் காட்டுங்கள்', 'ஒரு பணியைச் சிறு படிகளாகப் பிரிக்கவும்'],
  engineer: ['என் திறந்த பணிகளைச் சுருக்குங்கள்', 'அடுத்து நான் என்ன செய்ய வேண்டும்?', 'இன்றைய பணியைத் திட்டமிட உதவுங்கள்'],
  user: ['என் திறந்த பணிகளைச் சுருக்குங்கள்', 'அடுத்து நான் என்ன செய்ய வேண்டும்?', 'இன்றைய பணியைத் திட்டமிட உதவுங்கள்'],
  client: ['என் திட்ட முன்னேற்றத்தைச் சுருக்குங்கள்', 'மதிப்பாய்வுக்காக கோப்பு உள்ளதா?', 'அடுத்த திட்டக் கட்டம் என்ன?'],
  hr: ['இன்றைய HR சுருக்கத்தைத் தருங்கள்', 'நிலுவையில் உள்ள விடுப்புகள் எத்தனை?', 'செயலில் உள்ள குழுக்களைச் சுருக்குங்கள்'],
  qc: ['என் மதிப்பாய்வு பணிகளைச் சுருக்குங்கள்', 'QC மதிப்பாய்வுக்காக என்ன காத்திருக்கிறது?', 'இன்றைய மதிப்பாய்வை வரிசைப்படுத்துங்கள்'],
};

const TECHNICAL_KEYWORDS = [
  'awi',
  'blum',
  'hinge',
  'cabinet',
  'countertop',
  'overhang',
  'veneer',
  'laminate',
  'millwork',
  'clearance',
  'bracket',
  '101 qc',
  'checklist',
  'spec for',
];

function normalizeRoleKey(raw?: string | null): string {
  const k = (raw || '').trim().toLowerCase();
  if (k === 'qc_reviewer') return 'qc';
  if (k === 'pm') return 'project_manager';
  return k || 'engineer';
}

function renderFormattedText(content: string): React.ReactNode {
  return content.split('\n').map((line, i) => {
    const trimmed = line.trim();
    if (!trimmed) return <div key={i} className="h-1.5" />;
    const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    return (
      <div key={i} className={trimmed.startsWith('- ') ? 'pl-2' : ''}>
        {parts.map((part, idx) => {
          if (part.startsWith('**') && part.endsWith('**')) {
            return (
              <strong key={idx} className="font-semibold text-white">
                {part.slice(2, -2)}
              </strong>
            );
          }
          if (part.startsWith('`') && part.endsWith('`')) {
            return (
              <code
                key={idx}
                className="px-1 py-0.5 rounded bg-slate-800 text-cyan-300 font-mono text-[11px]"
              >
                {part.slice(1, -1)}
              </code>
            );
          }
          return <React.Fragment key={idx}>{part}</React.Fragment>;
        })}
      </div>
    );
  });
}

function QuadePetAvatar({ size = 36 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="shrink-0"
    >
      <polygon points="14,22 22,8 28,20" fill="#6366f1" />
      <polygon points="50,22 42,8 36,20" fill="#6366f1" />
      <circle cx="32" cy="36" r="20" fill="#1e293b" stroke="#6366f1" strokeWidth="2.5" />
      <ellipse cx="32" cy="44" rx="11" ry="8" fill="#0f172a" />
      <rect
        x="15"
        y="25"
        width="34"
        height="13"
        rx="6.5"
        fill="#020617"
        stroke="#22d3ee"
        strokeWidth="2.2"
      />
      <circle cx="24" cy="31.5" r="3.6" fill="#22d3ee" />
      <circle cx="25" cy="30.5" r="1.2" fill="#ffffff" />
      <circle cx="40" cy="31.5" r="3.6" fill="#22d3ee" />
      <circle cx="41" cy="30.5" r="1.2" fill="#ffffff" />
      <polygon points="29,39 35,39 32,43" fill="#f59e0b" />
    </svg>
  );
}

export default function QuadeAiPetChatbot() {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [language, setLanguage] = useState<'en' | 'ta'>('en');
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [showDocuments, setShowDocuments] = useState(false);
  const [selectedDocs, setSelectedDocs] = useState<string[]>([]);
  const [attachedFile, setAttachedFile] = useState<{ attachment_id: string; file_name: string } | null>(null);
  const [uploadToast, setUploadToast] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedCitationKey, setExpandedCitationKey] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatTurn[]>([]);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const dragNodeRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const isAuthPage = location.pathname.startsWith('/auth') || location.pathname === '/';
  const hasToken = Boolean(tokenManager.get());
  const roleKey = normalizeRoleKey(tokenManager.getUserRole());
  const firstName = (tokenManager.getUserName() || '').split(' ')[0] || '';
  const prompts = (language === 'ta' ? PROMPTS_TA : PROMPTS_EN)[roleKey] || PROMPTS_EN.engineer;

  const conversationsQ = useQuery({
    queryKey: ['assistant', 'conversations'],
    queryFn: () => quadeAssistAPI.listConversations(),
    enabled: isOpen && hasToken && !isAuthPage,
    staleTime: 15_000,
  });

  const documentsQ = useQuery({
    queryKey: ['assistant', 'documents'],
    queryFn: () => quadeAssistAPI.listDocuments(),
    enabled: isOpen && hasToken && !isAuthPage,
    staleTime: 20_000,
  });

  useEffect(() => {
    const onOpenAi = () => setIsOpen(true);
    window.addEventListener('quade:open-ai-chat', onOpenAi);
    return () => window.removeEventListener('quade:open-ai-chat', onOpenAi);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [isOpen]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isOpen, showHistory, showDocuments]);

  if (isAuthPage || !hasToken) {
    return null;
  }

  const matchWo = location.pathname.match(/\/projects\/([^/]+)\/work-orders\/([^/]+)/);
  const activeProjectId = matchWo ? matchWo[1] : undefined;
  const activeWorkOrderId = matchWo ? matchWo[2] : undefined;

  const startNewChat = () => {
    setActiveConvId(null);
    setMessages([]);
    setInput('');
    setErrorMsg('');
    setShowHistory(false);
    setShowDocuments(false);
  };

  const openSavedConversation = async (convId: string, convLang: 'en' | 'ta') => {
    setActiveConvId(convId);
    setLanguage(convLang === 'ta' ? 'ta' : 'en');
    setShowHistory(false);
    setErrorMsg('');
    setLoading(true);
    try {
      const savedMsgs = await quadeAssistAPI.listMessages(convId);
      setMessages(
        savedMsgs.map((m) => ({
          id: m.id,
          sender: m.role === 'user' ? 'user' : 'ai',
          text: m.content,
          timestamp: m.created_at
            ? new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            : '',
        }))
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not load conversation history.');
    } finally {
      setLoading(false);
    }
  };

  const sendQuestion = async (
    questionText: string,
    opts?: { regenerateMessageId?: string }
  ) => {
    const trimmed = questionText.trim();
    if ((!trimmed && !attachedFile) || loading) return;
    const effectivePrompt = trimmed || `Please summarize and analyze the attached file (${attachedFile?.file_name}).`;
    const activeAttachment = attachedFile;

    setErrorMsg('');
    setUploadToast(null);
    setShowHistory(false);
    setShowDocuments(false);

    if (!opts?.regenerateMessageId) {
      const userTurn: ChatTurn = {
        id: `user-${Date.now()}`,
        sender: 'user',
        text: activeAttachment
          ? `📎 ${activeAttachment.file_name}\n${effectivePrompt}`
          : effectivePrompt,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      setMessages((prev) => [...prev, userTurn]);
      setInput('');
      setAttachedFile(null);
    }

    setLoading(true);

    // Use /api/v1/ai/chat whenever a file attachment is attached or for technical AWI/Blum/millwork RAG questions
    const lower = effectivePrompt.toLowerCase();
    const isTechnicalRag =
      Boolean(activeAttachment) ||
      (language === 'en' &&
        selectedDocs.length === 0 &&
        !opts?.regenerateMessageId &&
        roleKey !== 'client' &&
        TECHNICAL_KEYWORDS.some((kw) => lower.includes(kw)));

    try {
      if (isTechnicalRag) {
        const res = await aiPlatformAPI.ask({
          question: effectivePrompt,
          project_id: activeProjectId,
          work_order_id: activeWorkOrderId,
          attachment_id: activeAttachment?.attachment_id || null,
          history: messages.slice(-12).map((m) => ({
            role: m.sender === 'user' ? 'user' : 'assistant',
            content: m.text,
          })),
        });
        const aiTurn: ChatTurn = {
          id: `ai-${Date.now()}`,
          logId: res.log_id,
          sender: 'ai',
          text: res.answer,
          model: res.model,
          isTechnical: res.is_technical,
          citations: res.citations,
          searchResults: res.search_results,
          uncertaintyFlagged: res.uncertainty_flagged,
          feedbackGiven: null,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        };
        setMessages((prev) => [...prev, aiTurn]);
      } else {
        const res = await quadeAssistAPI.chat({
          message: trimmed,
          conversation_id: activeConvId,
          document_ids: selectedDocs,
          language,
          regenerate_message_id: opts?.regenerateMessageId || null,
        });
        setActiveConvId(res.conversation_id);
        const aiTurn: ChatTurn = {
          id: res.message.id,
          sender: 'ai',
          text: res.message.content,
          searchResults: res.search_results,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        };
        if (opts?.regenerateMessageId) {
          setMessages((prev) =>
            prev.map((m) => (m.id === opts.regenerateMessageId ? aiTurn : m))
          );
        } else {
          setMessages((prev) => [...prev, aiTurn]);
        }
        await queryClient.invalidateQueries({ queryKey: ['assistant', 'conversations'] });
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'QUADE AI could not complete that request.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegenerate = async () => {
    if (loading || messages.length < 2) return;
    const last = messages[messages.length - 1];
    const prev = messages[messages.length - 2];
    if (last?.sender !== 'ai' || prev?.sender !== 'user') return;
    await sendQuestion(prev.text, { regenerateMessageId: last.id });
  };

  const handleFeedback = async (turn: ChatTurn, rating: 1 | -1) => {
    if (!turn.logId) return;
    try {
      await aiPlatformAPI.submitFeedback(turn.logId, rating);
      setMessages((prev) =>
        prev.map((m) => (m.id === turn.id ? { ...m, feedbackGiven: rating } : m))
      );
    } catch {
      // non-blocking
    }
  };

  const handleEscalate = async (turn: ChatTurn) => {
    if (!turn.logId) return;
    try {
      const res = await aiPlatformAPI.escalateToQuestion(
        turn.logId,
        true,
        'Escalated from QUADE AI Assistant'
      );
      setMessages((prev) =>
        prev.map((m) => (m.id === turn.id ? { ...m, escalatedQuestionId: res.question_id } : m))
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not escalate question.');
    }
  };

  const handleUploadFile = async (file?: File) => {
    if (!file) return;
    const ext = `.${(file.name.split('.').pop() || '').toLowerCase()}`;
    const allowed = new Set(['.pdf', '.xlsx', '.xlsm', '.csv', '.docx']);
    if (!allowed.has(ext)) {
      const msg = 'Unsupported file type. Please upload a PDF, XLSX, CSV, or DOCX file.';
      setUploadToast(msg);
      setTimeout(() => setUploadToast((curr) => (curr === msg ? null : curr)), 5000);
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      const msg = 'File is too large. Maximum supported size is 20 MB.';
      setUploadToast(msg);
      setTimeout(() => setUploadToast((curr) => (curr === msg ? null : curr)), 5000);
      return;
    }

    setUploadBusy(true);
    setErrorMsg('');
    setUploadToast(null);
    try {
      const saved = await aiPlatformAPI.uploadChatAttachment(file);
      setAttachedFile({
        attachment_id: saved.attachment_id,
        file_name: saved.file_name,
      });
    } catch (err: any) {
      const msg = err?.message || 'File upload failed. Please try again.';
      setUploadToast(msg);
      setTimeout(() => setUploadToast((curr) => (curr === msg ? null : curr)), 5000);
    } finally {
      setUploadBusy(false);
    }
  };

  const toggleDocument = (docId: string) => {
    setSelectedDocs((curr) => {
      if (curr.includes(docId)) return curr.filter((x) => x !== docId);
      if (curr.length >= 3) {
        setErrorMsg('Attach up to 3 documents to one question.');
        return curr;
      }
      setErrorMsg('');
      return [...curr, docId];
    });
  };

  const handleDeleteDoc = async (doc: AssistantDocumentRecord) => {
    try {
      await quadeAssistAPI.deleteDocument(doc.id);
      setSelectedDocs((curr) => curr.filter((id) => id !== doc.id));
      await queryClient.invalidateQueries({ queryKey: ['assistant', 'documents'] });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not remove document.');
    }
  };

  const handleDeleteConv = async (convId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await quadeAssistAPI.deleteConversation(convId);
      if (activeConvId === convId) startNewChat();
      await queryClient.invalidateQueries({ queryKey: ['assistant', 'conversations'] });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not delete chat.');
    }
  };

  const toggleLanguage = async () => {
    const next = language === 'en' ? 'ta' : 'en';
    setLanguage(next);
    if (activeConvId) {
      try {
        await quadeAssistAPI.updateConversationLanguage(activeConvId, next);
      } catch {
        // non-blocking
      }
    }
  };

  const copyTurn = async (turn: ChatTurn) => {
    try {
      await navigator.clipboard.writeText(turn.text);
      setCopiedId(turn.id);
      setTimeout(() => setCopiedId(null), 1400);
    } catch {
      // ignore
    }
  };

  return (
    <div className="fixed bottom-5 right-5 z-[60]">
      {!isOpen ? (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          className="group flex items-center gap-2.5 pl-2.5 pr-4 py-2 rounded-full bg-[#111C32] hover:bg-[#172544] border border-indigo-500/40 shadow-2xl shadow-indigo-950/60 transition-all hover:-translate-y-0.5"
          title="Open QUADE AI Assistant"
        >
          <QuadePetAvatar size={32} />
          <div className="text-left">
            <div className="text-xs font-bold text-white leading-tight flex items-center gap-1">
              <span>QUADE AI</span>
              <Sparkles className="w-3 h-3 text-cyan-300" />
            </div>
            <div className="text-[10px] text-slate-400 leading-tight">
              Copilot · Docs · {language === 'ta' ? 'தமிழ்' : 'EN'}
            </div>
          </div>
        </button>
      ) : (
        <Draggable nodeRef={dragNodeRef} handle=".quade-ai-drag-handle" bounds="body">
          <div
            ref={dragNodeRef}
            className="w-[410px] max-w-[calc(100vw-2rem)] h-[600px] max-h-[calc(100vh-4rem)] bg-[#0D172A] border border-slate-700 rounded-2xl shadow-2xl shadow-black/70 flex flex-col overflow-hidden"
          >
            {/* Draggable Header with New Chat, History, Language, Minimize */}
            <div className="quade-ai-drag-handle cursor-move flex items-center gap-2 border-b border-slate-700 bg-[#111C32] px-3 py-2.5 select-none">
              <QuadePetAvatar size={32} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-bold text-white truncate">QUADE AI</span>
                  <GripHorizontal className="w-3.5 h-3.5 text-slate-500" />
                </div>
                <div className="text-[10px] text-slate-400 truncate">
                  Workplace Copilot · {roleKey.replace('_', ' ').toUpperCase()}
                </div>
              </div>
              <button
                type="button"
                onClick={startNewChat}
                title="New chat"
                className="p-1.5 rounded-lg text-slate-300 hover:bg-white/10 hover:text-white"
              >
                <Plus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowHistory((v) => !v);
                  setShowDocuments(false);
                }}
                title="Chat history"
                className={`p-1.5 rounded-lg transition ${
                  showHistory ? 'bg-indigo-500/25 text-indigo-200' : 'text-slate-300 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Clock3 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => void toggleLanguage()}
                title={language === 'en' ? 'Switch to Tamil' : 'Switch to English'}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-300 hover:bg-white/10 hover:text-white"
              >
                <Languages className="w-3.5 h-3.5" />
                {language === 'en' ? 'EN' : 'தமிழ்'}
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                title="Minimize"
                className="p-1.5 rounded-lg text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <Minimize2 className="w-4 h-4" />
              </button>
            </div>

            {/* Body: Chat History / Document Library / Messages */}
            {showHistory ? (
              <div className="flex-1 overflow-y-auto p-3.5">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Recent Saved Chats
                  </h3>
                  <button
                    type="button"
                    onClick={startNewChat}
                    className="text-xs text-cyan-300 hover:text-white"
                  >
                    + New chat
                  </button>
                </div>
                {conversationsQ.isLoading ? (
                  <div className="p-4 text-xs text-slate-400 flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading chats…
                  </div>
                ) : (conversationsQ.data || []).length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-700 p-6 text-center text-xs text-slate-400">
                    Your saved conversations will appear here.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {(conversationsQ.data || []).map((chat) => (
                      <div
                        key={chat.id}
                        onClick={() => void openSavedConversation(chat.id, chat.language)}
                        className={`group flex items-center gap-2.5 rounded-xl px-3 py-2.5 cursor-pointer transition hover:bg-white/[0.06] ${
                          chat.id === activeConvId
                            ? 'bg-indigo-500/20 border border-indigo-400/30'
                            : 'border border-transparent'
                        }`}
                      >
                        <MessageCircle className="w-4 h-4 shrink-0 text-cyan-300" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-medium text-slate-100">{chat.title}</div>
                          <div className="text-[10px] text-slate-500">
                            {chat.updated_at ? new Date(chat.updated_at).toLocaleString() : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => void handleDeleteConv(chat.id, e)}
                          className="opacity-0 group-hover:opacity-100 p-1 rounded text-slate-500 hover:text-red-300 hover:bg-red-500/10"
                          title="Delete chat"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : showDocuments ? (
              <div className="flex-1 overflow-y-auto p-3.5">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Document Library
                    </h3>
                    <p className="text-[11px] text-slate-400">Attach up to 3 files (PDF, DOCX, XLSX, CSV, TXT).</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    disabled={uploadBusy}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                  >
                    <Paperclip className="w-3.5 h-3.5" />
                    {uploadBusy ? 'Reading…' : 'Upload'}
                  </button>
                </div>
                {documentsQ.isLoading ? (
                  <div className="p-4 text-xs text-slate-400 flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading documents…
                  </div>
                ) : (documentsQ.data || []).length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-700 p-6 text-center text-xs text-slate-400">
                    Upload a PDF, Word, Excel, CSV, or TXT file to ask questions about it.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {(documentsQ.data || []).map((doc) => (
                      <div
                        key={doc.id}
                        className={`flex items-center gap-2 rounded-xl border p-2.5 ${
                          selectedDocs.includes(doc.id)
                            ? 'border-cyan-500/40 bg-cyan-500/10'
                            : 'border-slate-700 bg-[#111C32]'
                        }`}
                      >
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={selectedDocs.includes(doc.id)}
                            onChange={() => toggleDocument(doc.id)}
                            className="accent-cyan-400"
                          />
                          <FileText className="w-4 h-4 shrink-0 text-cyan-300" />
                          <span className="min-w-0">
                            <span className="block truncate text-xs text-slate-100">{doc.filename}</span>
                            <span className="text-[10px] uppercase text-slate-500">
                              {doc.file_type} · {new Date(doc.created_at).toLocaleDateString()}
                            </span>
                          </span>
                        </label>
                        <button
                          type="button"
                          onClick={() => void handleDeleteDoc(doc)}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-red-500/10 hover:text-red-300"
                          title="Delete document"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setShowDocuments(false)}
                  className="mt-4 w-full rounded-lg border border-slate-700 py-2 text-xs font-semibold text-slate-300 hover:bg-white/5"
                >
                  Back to chat
                </button>
              </div>
            ) : (
              <>
                <div ref={scrollRef} className="flex-1 overflow-y-auto p-3.5 space-y-3.5">
                  {messages.length === 0 ? (
                    <div className="rounded-2xl border border-slate-700 bg-[#111C32] p-3.5 space-y-3">
                      <p className="text-xs leading-relaxed text-slate-200">
                        {language === 'ta'
                          ? `வணக்கம்${firstName ? ` ${firstName}` : ''}! உங்கள் திட்டங்கள், பணிகள், QC நிலை, அல்லது இணைக்கப்பட்ட ஆவணங்கள் குறித்து கேளுங்கள்.`
                          : `Hi${firstName ? ` ${firstName}` : ''}! I'm QUADE AI. Ask about live workspace metrics, AWI/Blum millwork specs with RAG citations, or attach PDF/Excel/Word files to analyze.`}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {prompts.map((prompt) => (
                          <button
                            key={prompt}
                            type="button"
                            onClick={() => void sendQuestion(prompt)}
                            className="rounded-full border border-slate-600 px-2.5 py-1 text-left text-[11px] text-slate-300 hover:border-indigo-400 hover:text-white transition"
                          >
                            {prompt}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    messages.map((turn, idx) => {
                      const isLastAi = turn.sender === 'ai' && idx === messages.length - 1;
                      if (turn.sender === 'user') {
                        return (
                          <div key={turn.id} className="flex justify-end">
                            <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-indigo-600 px-3.5 py-2.5 text-xs text-white whitespace-pre-wrap">
                              {turn.text}
                            </div>
                          </div>
                        );
                      }
                      return (
                        <div key={turn.id} className="space-y-1.5">
                          <div className="rounded-2xl rounded-tl-sm border border-slate-700 bg-[#111C32] px-3.5 py-2.5 text-xs leading-relaxed text-slate-100">
                            {renderFormattedText(turn.text)}

                            {/* Phase 20: Clickable Search Result Links (Projects, Work Orders, Files, Employees) */}
                            {turn.searchResults && turn.searchResults.length > 0 && (
                              <div className="mt-2.5 pt-2 border-t border-[#25273a] space-y-1.5">
                                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#a98ae8] flex items-center gap-1">
                                  <Search className="w-3 h-3" /> Quick Links ({turn.searchResults.length})
                                </div>
                                {turn.searchResults.map((item) => {
                                  const typeLabel =
                                    item.type === 'work_order'
                                      ? 'Work Order'
                                      : item.type === 'project'
                                      ? 'Project'
                                      : item.type === 'file'
                                      ? 'File'
                                      : 'Team';
                                  const TypeIcon =
                                    item.type === 'project'
                                      ? FolderKanban
                                      : item.type === 'work_order'
                                      ? ClipboardList
                                      : item.type === 'file'
                                      ? FileText
                                      : UserIcon;
                                  return (
                                    <button
                                      key={`${turn.id}-${item.type}-${item.id}`}
                                      type="button"
                                      onClick={() => navigate(item.link)}
                                      className="group flex w-full items-center justify-between gap-2 rounded-lg bg-[#141520] border border-[#25273a] hover:border-[#a98ae8] px-2.5 py-1.5 text-left transition-colors"
                                    >
                                      <div className="flex items-center gap-2 min-w-0">
                                        <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#a98ae8]/15 text-[#a98ae8]">
                                          <TypeIcon className="w-3.5 h-3.5" />
                                        </span>
                                        <div className="min-w-0">
                                          <div className="text-[11px] font-medium text-slate-100 group-hover:text-white truncate">
                                            {item.title}
                                          </div>
                                          <div className="text-[10px] text-slate-400 flex items-center gap-1.5 truncate">
                                            <span className="text-[#a98ae8] font-medium">{typeLabel}</span>
                                            {item.subtitle && <span>· {item.subtitle}</span>}
                                          </div>
                                        </div>
                                      </div>
                                      <ExternalLink className="w-3.5 h-3.5 shrink-0 text-slate-500 group-hover:text-[#a98ae8] transition-colors" />
                                    </button>
                                  );
                                })}
                              </div>
                            )}

                            {/* RAG Citations */}
                            {turn.citations && turn.citations.length > 0 && (
                              <div className="mt-2.5 pt-2 border-t border-slate-700/80 space-y-1">
                                <div className="text-[10px] font-semibold uppercase tracking-wider text-cyan-300 flex items-center gap-1">
                                  <BookOpen className="w-3 h-3" /> Sources ({turn.citations.length})
                                </div>
                                {turn.citations.map((cit, cIdx) => {
                                  const key = `${turn.id}-${cIdx}`;
                                  const expanded = expandedCitationKey === key;
                                  return (
                                    <button
                                      key={key}
                                      type="button"
                                      onClick={() => setExpandedCitationKey(expanded ? null : key)}
                                      className="block w-full text-left px-2 py-1 rounded bg-[#0D172A] border border-slate-700 text-[10px] text-slate-300 hover:border-cyan-500/40"
                                    >
                                      <div className="font-semibold text-cyan-200 truncate">{cit.title}</div>
                                      {expanded && cit.snippet && (
                                        <div className="mt-1 text-slate-400">{cit.snippet}</div>
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                            )}

                            {/* Escalation Warning if AI was uncertain */}
                            {turn.uncertaintyFlagged && turn.logId && !turn.escalatedQuestionId && (
                              <button
                                type="button"
                                onClick={() => void handleEscalate(turn)}
                                className="mt-2 inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-500/15 border border-amber-500/40 text-[10px] text-amber-200 hover:bg-amber-500/25"
                              >
                                <AlertTriangle className="w-3 h-3" />
                                Escalate to PM / Product Engineer
                              </button>
                            )}
                            {turn.escalatedQuestionId && (
                              <div className="mt-2 text-[10px] text-emerald-400">
                                Escalated to PM / Product Engineer!
                              </div>
                            )}
                          </div>

                          {/* Action Row: Copy, Regenerate, Feedback */}
                          <div className="flex items-center gap-2.5 px-1 text-[10px] text-slate-500">
                            <button
                              type="button"
                              onClick={() => void copyTurn(turn)}
                              className="inline-flex items-center gap-1 hover:text-slate-200"
                            >
                              {copiedId === turn.id ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-400" />
                                  <span className="text-emerald-400">Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                            {isLastAi && (
                              <button
                                type="button"
                                disabled={loading}
                                onClick={() => void handleRegenerate()}
                                className="inline-flex items-center gap-1 hover:text-slate-200 disabled:opacity-40"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>Regenerate</span>
                              </button>
                            )}
                            {turn.logId && (
                              <div className="ml-auto flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleFeedback(turn, 1)}
                                  className={turn.feedbackGiven === 1 ? 'text-emerald-400' : 'hover:text-white'}
                                  title="Helpful"
                                >
                                  <ThumbsUp className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleFeedback(turn, -1)}
                                  className={turn.feedbackGiven === -1 ? 'text-red-400' : 'hover:text-white'}
                                  title="Not helpful"
                                >
                                  <ThumbsDown className="w-3 h-3" />
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}

                  {loading && (
                    <div className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#111C32] border border-slate-700 w-fit text-xs text-slate-300">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-300" />
                      <span>Thinking…</span>
                    </div>
                  )}

                  {errorMsg && (
                    <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
                      {errorMsg}
                    </div>
                  )}
                </div>

                {/* Upload Error Toast */}
                {uploadToast && (
                  <div className="mx-3 mb-2 flex items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                    <span className="truncate">{uploadToast}</span>
                    <button
                      type="button"
                      onClick={() => setUploadToast(null)}
                      className="text-rose-300 hover:text-white shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Uploaded Attachment Preview Chip + Selected Library Chips */}
                {(attachedFile || selectedDocs.length > 0) && (
                  <div className="flex flex-wrap gap-1.5 border-t border-[#25273a] px-3 py-2 bg-[#141520]">
                    {attachedFile && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#1a1b26] border border-[#25273a] px-2.5 py-1 text-[11px] font-medium text-[#a98ae8]">
                        <span aria-hidden="true">📎</span>
                        <span className="max-w-44 truncate">{attachedFile.file_name}</span>
                        <button
                          type="button"
                          onClick={() => setAttachedFile(null)}
                          className="ml-0.5 text-[10px] text-slate-400 hover:text-white"
                          title="Remove attachment"
                        >
                          (Remove)
                        </button>
                      </span>
                    )}
                    {selectedDocs.map((id) => {
                      const doc = (documentsQ.data || []).find((d) => d.id === id);
                      if (!doc) return null;
                      return (
                        <span
                          key={id}
                          className="inline-flex items-center gap-1 rounded-full bg-[#1a1b26] border border-[#25273a] px-2.5 py-1 text-[10px] text-[#a98ae8]"
                        >
                          <FileText className="w-3 h-3" />
                          <span className="max-w-32 truncate">{doc.filename}</span>
                          <button type="button" onClick={() => toggleDocument(id)}>
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}

                {/* Input Composer */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void sendQuestion(input);
                  }}
                  className="border-t border-[#25273a] bg-[#141520] p-2.5"
                >
                  <div className="flex items-end gap-2">
                    <textarea
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          void sendQuestion(input);
                        }
                      }}
                      placeholder={
                        language === 'ta'
                          ? 'உங்கள் கேள்வியை எழுதுங்கள்…'
                          : attachedFile
                          ? `Ask a question about ${attachedFile.file_name}…`
                          : 'Ask about projects, specs, or attach PDF/Excel/Word…'
                      }
                      rows={1}
                      maxLength={4000}
                      className="max-h-24 min-h-10 flex-1 resize-none rounded-xl border border-[#25273a] bg-[#101116] px-3 py-2.5 text-xs text-white placeholder:text-slate-500 focus:border-[#a98ae8] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={uploadBusy}
                      onClick={() => fileRef.current?.click()}
                      title="Attach file (PDF, XLSX, CSV, DOCX — max 20 MB)"
                      className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl transition ${
                        attachedFile || selectedDocs.length
                          ? 'bg-[#1a1b26] border border-[#25273a] text-[#a98ae8]'
                          : 'text-slate-300 hover:bg-white/10 hover:text-white'
                      } disabled:opacity-50`}
                    >
                      {uploadBusy ? (
                        <Loader2 className="w-4 h-4 animate-spin text-[#a98ae8]" />
                      ) : (
                        <Paperclip className="w-4 h-4" />
                      )}
                    </button>
                    <input
                      ref={fileRef}
                      type="file"
                      accept=".pdf,.xlsx,.csv,.docx"
                      hidden
                      onChange={(e) => {
                        void handleUploadFile(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="submit"
                      disabled={(!input.trim() && !attachedFile) || loading || uploadBusy}
                      className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#a98ae8] hover:bg-[#9a78e0] text-[#101116] disabled:opacity-40 transition"
                      aria-label="Send"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between px-1 text-[10px] text-slate-500">
                    <span>
                      {language === 'ta'
                        ? 'தமிழ் அல்லது ஆங்கிலத்தில் கேளுங்கள்'
                        : 'Role-scoped workspace + RAG citations'}
                    </span>
                    <span>{input.length}/4000</span>
                  </div>
                </form>
              </>
            )}
          </div>
        </Draggable>
      )}
    </div>
  );
}
