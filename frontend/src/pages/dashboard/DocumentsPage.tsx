import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import {
  ArrowLeft,
  BookOpen,
  ChevronRight,
  Download,
  ExternalLink,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderKanban,
  FolderOpen,
  GraduationCap,
  Layers,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import DashboardLayout from '../../layouts/DashboardLayout';
import LearningCenter from '../../components/LearningCenter';
import { documentsCenterAPI, CompanyDocumentItem } from '../../lib/api';

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface FolderCardMeta {
  id: string;
  title: string;
  subtitle: string;
  countLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  tabGradient: string;
  iconTone: string;
  glowColor: string;
  kind: 'learning' | 'all_docs' | 'category';
}

function getCategoryStyle(cat: string): {
  icon: React.ComponentType<{ className?: string }>;
  tabGradient: string;
  iconTone: string;
  glowColor: string;
  subtitle: string;
} {
  const key = cat.toLowerCase();
  if (key.includes('draw') || key.includes('cad') || key.includes('shop')) {
    return {
      icon: Layers,
      tabGradient: 'from-blue-500 to-cyan-500',
      iconTone: 'text-cyan-300 bg-cyan-500/15 border-cyan-400/30',
      glowColor: 'hover:border-cyan-400/50 hover:shadow-[0_20px_50px_rgba(34,211,238,0.16)]',
      subtitle: 'CAD elevations, shop drawings & revisions',
    };
  }
  if (key.includes('qc') || key.includes('inspect') || key.includes('check')) {
    return {
      icon: ShieldCheck,
      tabGradient: 'from-emerald-500 to-teal-500',
      iconTone: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/30',
      glowColor: 'hover:border-emerald-400/50 hover:shadow-[0_20px_50px_rgba(16,185,129,0.16)]',
      subtitle: '101 QC reports, redlines & sign-offs',
    };
  }
  if (key.includes('spec') || key.includes('wbs') || key.includes('sheet') || key.includes('excel')) {
    return {
      icon: FileSpreadsheet,
      tabGradient: 'from-indigo-500 to-blue-500',
      iconTone: 'text-blue-300 bg-blue-500/15 border-blue-400/30',
      glowColor: 'hover:border-blue-400/50 hover:shadow-[0_20px_50px_rgba(59,130,246,0.18)]',
      subtitle: 'Project specs, schedules & WBS sheets',
    };
  }
  if (key.includes('client') || key.includes('intake') || key.includes('submittal')) {
    return {
      icon: FileCheck2,
      tabGradient: 'from-amber-500 to-orange-500',
      iconTone: 'text-amber-300 bg-amber-500/15 border-amber-400/30',
      glowColor: 'hover:border-amber-400/50 hover:shadow-[0_20px_50px_rgba(245,158,11,0.16)]',
      subtitle: 'Client intake files & approved submittals',
    };
  }
  return {
    icon: Folder,
    tabGradient: 'from-sky-500 to-blue-600',
    iconTone: 'text-sky-300 bg-sky-500/15 border-sky-400/30',
    glowColor: 'hover:border-blue-400/50 hover:shadow-[0_20px_50px_rgba(37,99,235,0.18)]',
    subtitle: 'Project files & shared documentation',
  };
}

function Folder3DCard({
  folder,
  onOpen,
}: {
  folder: FolderCardMeta;
  onOpen: () => void;
}) {
  const Icon = folder.icon;
  return (
    <motion.button
      type="button"
      whileHover={{ y: -6, scale: 1.01 }}
      whileTap={{ scale: 0.99 }}
      transition={{ type: 'spring', stiffness: 320, damping: 22 }}
      onClick={onOpen}
      className="group relative text-left w-full pt-3 focus:outline-none"
    >
      {/* 3D Folder Top Tab */}
      <div
        className={`absolute top-0 left-3 h-5 w-24 rounded-t-xl bg-gradient-to-r ${folder.tabGradient} opacity-85 group-hover:opacity-100 transition-opacity shadow-md`}
      />
      {/* Back Folder Plate (Depth Layer) */}
      <div className="absolute inset-x-1.5 top-2.5 bottom-1 rounded-2xl bg-[#16233a] border border-white/10 -z-10 transition-transform duration-300 group-hover:translate-y-0.5" />

      {/* Front 3D Folder Surface */}
      <div
        className={`relative rounded-2xl border border-white/10 bg-gradient-to-br from-[#131f33] via-[#0e1728] to-[#0b1220] p-5 shadow-[0_14px_34px_rgba(0,0,0,0.45)] transition-all duration-300 ${folder.glowColor}`}
      >
        <div className="flex items-start justify-between gap-3">
          <div
            className={`w-12 h-12 rounded-xl border flex items-center justify-center shadow-inner ${folder.iconTone}`}
          >
            <Icon className="w-6 h-6" />
          </div>
          <span className="px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/10 text-[11px] font-semibold text-slate-300">
            {folder.countLabel}
          </span>
        </div>

        <div className="mt-4">
          <h3 className="text-base font-bold text-white group-hover:text-cyan-300 transition-colors truncate">
            {folder.title}
          </h3>
          <p className="text-xs text-slate-400 mt-1 line-clamp-2 leading-relaxed">
            {folder.subtitle}
          </p>
        </div>

        <div className="mt-4 pt-3 border-t border-white/[0.07] flex items-center justify-between text-[11px] font-semibold text-blue-400 group-hover:text-cyan-300">
          <span>Open Folder</span>
          <ChevronRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-1" />
        </div>
      </div>
    </motion.button>
  );
}

interface DocumentsPageProps {
  initialFolder?: string | null;
}

export default function DocumentsPage({ initialFolder = null }: DocumentsPageProps) {
  const [activeFolder, setActiveFolder] = useState<string | null>(initialFolder);
  const [search, setSearch] = useState('');
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [learningNotice, setLearningNotice] = useState<string | null>(null);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['documents', 'center', 'ALL'],
    queryFn: () => documentsCenterAPI.listAll({}),
    staleTime: 30_000,
  });

  const allDocs = data?.documents || [];
  const categories = data?.categories || [];

  const countsByCategory = useMemo(() => {
    const map: Record<string, number> = {};
    allDocs.forEach((d) => {
      const cat = (d.category || 'GENERAL').trim() || 'GENERAL';
      map[cat] = (map[cat] || 0) + 1;
    });
    return map;
  }, [allDocs]);

  const folderCards: FolderCardMeta[] = useMemo(() => {
    const cards: FolderCardMeta[] = [
      {
        id: 'LEARNING_CENTER',
        title: 'Learning Center & SOPs',
        subtitle: 'Training modules, millwork SOPs, AWI standards & skill certifications',
        countLabel: 'Training Hub',
        icon: GraduationCap,
        tabGradient: 'from-cyan-400 to-blue-600',
        iconTone: 'text-cyan-300 bg-cyan-500/15 border-cyan-400/30',
        glowColor: 'hover:border-cyan-400/50 hover:shadow-[0_20px_50px_rgba(34,211,238,0.2)]',
        kind: 'learning',
      },
      {
        id: 'ALL_DOCUMENTS',
        title: 'All Company Documents',
        subtitle: 'Complete S3 library of project drawings, specs & deliverables',
        countLabel: `${allDocs.length} file${allDocs.length === 1 ? '' : 's'}`,
        icon: FolderOpen,
        tabGradient: 'from-blue-600 to-indigo-500',
        iconTone: 'text-blue-300 bg-blue-500/15 border-blue-400/30',
        glowColor: 'hover:border-blue-400/50 hover:shadow-[0_20px_50px_rgba(37,99,235,0.22)]',
        kind: 'all_docs',
      },
    ];

    const catSet = new Set<string>([...categories, ...Object.keys(countsByCategory)]);
    Array.from(catSet)
      .sort()
      .forEach((cat) => {
        const style = getCategoryStyle(cat);
        const count = countsByCategory[cat] || 0;
        cards.push({
          id: `CAT:${cat}`,
          title: cat.replace(/_/g, ' '),
          subtitle: style.subtitle,
          countLabel: `${count} file${count === 1 ? '' : 's'}`,
          icon: style.icon,
          tabGradient: style.tabGradient,
          iconTone: style.iconTone,
          glowColor: style.glowColor,
          kind: 'category',
        });
      });

    return cards;
  }, [allDocs.length, categories, countsByCategory]);

  const docs = useMemo(() => {
    let items = allDocs;
    if (activeFolder && activeFolder.startsWith('CAT:')) {
      const targetCat = activeFolder.slice(4);
      items = items.filter((d) => ((d.category || 'GENERAL').trim() || 'GENERAL') === targetCat);
    }
    const term = search.trim().toLowerCase();
    if (!term) return items;
    return items.filter(
      (d) =>
        d.title.toLowerCase().includes(term) ||
        d.file_name.toLowerCase().includes(term) ||
        d.project_name.toLowerCase().includes(term) ||
        (d.category || '').toLowerCase().includes(term)
    );
  }, [allDocs, activeFolder, search]);

  const activeFolderLabel = useMemo(() => {
    if (!activeFolder) return null;
    if (activeFolder === 'LEARNING_CENTER') return 'Learning Center & SOPs';
    if (activeFolder === 'ALL_DOCUMENTS') return 'All Company Documents';
    if (activeFolder.startsWith('CAT:')) return activeFolder.slice(4).replace(/_/g, ' ');
    return activeFolder;
  }, [activeFolder]);

  const handleDownload = async (doc: CompanyDocumentItem, disposition: 'inline' | 'attachment') => {
    setErrorMsg(null);
    setDownloadingId(doc.id);
    try {
      const res = await documentsCenterAPI.getDownloadUrl(doc.id, disposition);
      if (res?.download_url) {
        window.open(res.download_url, '_blank', 'noopener,noreferrer');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to generate download URL for this document.');
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <DashboardLayout title="Documents & Learning Center">
      <div className="space-y-6">
        {/* Top Header + Breadcrumb */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs text-slate-400 mb-1">
              <button
                type="button"
                onClick={() => {
                  setActiveFolder(null);
                  setSearch('');
                }}
                className="hover:text-cyan-300 transition-colors font-medium"
              >
                Documents &amp; Learning Center
              </button>
              {activeFolderLabel && (
                <>
                  <ChevronRight className="w-3.5 h-3.5 text-slate-600" />
                  <span className="text-blue-400 font-semibold">{activeFolderLabel}</span>
                </>
              )}
            </div>
            <h2 className="text-xl font-bold text-white flex items-center gap-2.5">
              {activeFolder === 'LEARNING_CENTER' ? (
                <BookOpen className="w-5 h-5 text-cyan-400" />
              ) : (
                <FolderOpen className="w-5 h-5 text-blue-400" />
              )}
              {activeFolderLabel || 'Documents & Learning Center'}
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Unified file-explorer hub for S3 project documents, drawings, SOPs, and engineering learning resources.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {activeFolder && (
              <button
                type="button"
                onClick={() => {
                  setActiveFolder(null);
                  setSearch('');
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-semibold text-slate-200 transition"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                All Folders
              </button>
            )}
            {activeFolder !== 'LEARNING_CENTER' && (
              <button
                type="button"
                onClick={() => void refetch()}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#0b1220] border border-white/10 hover:border-blue-400/50 text-xs font-medium text-slate-200 transition"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            )}
          </div>
        </div>

        {/* ROOT VIEW: 3D Folder Explorer Grid */}
        {!activeFolder && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
            {folderCards.map((folder) => (
              <Folder3DCard
                key={folder.id}
                folder={folder}
                onOpen={() => setActiveFolder(folder.id)}
              />
            ))}
          </div>
        )}

        {/* FOLDER VIEW 1: Learning Center */}
        {activeFolder === 'LEARNING_CENTER' && (
          <div className="space-y-4">
            {learningNotice && (
              <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-400/30 text-xs text-blue-200">
                {learningNotice}
              </div>
            )}
            <LearningCenter
              onNotify={(msg) => {
                setLearningNotice(msg);
                window.setTimeout(() => setLearningNotice(null), 4000);
              }}
            />
          </div>
        )}

        {/* FOLDER VIEW 2: Documents Table */}
        {activeFolder && activeFolder !== 'LEARNING_CENTER' && (
          <>
            <div className="flex flex-col sm:flex-row gap-3 bg-[#0b1220] border border-white/10 rounded-xl p-4">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by document title, filename, project, or category..."
                  className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#070b14] border border-white/10 focus:border-blue-500 text-sm text-white placeholder-slate-500 focus:outline-none"
                />
              </div>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300">
                {errorMsg}
              </div>
            )}

            <div className="bg-[#0b1220] border border-white/10 rounded-xl overflow-hidden">
              {isLoading ? (
                <div className="p-10 text-center text-sm text-slate-400">Loading documents...</div>
              ) : docs.length === 0 ? (
                <div className="p-12 text-center">
                  <FileText className="w-10 h-10 text-slate-600 mx-auto mb-3" />
                  <div className="text-sm font-medium text-slate-300">No documents found in this folder</div>
                  <p className="text-xs text-slate-500 mt-1">
                    Upload drawings or specifications inside any Project Workspace to see them here.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-[#070b14] border-b border-white/10 text-[11px] uppercase tracking-wider text-slate-400">
                      <tr>
                        <th className="px-4 py-3">Document</th>
                        <th className="px-4 py-3">Project</th>
                        <th className="px-4 py-3">Category</th>
                        <th className="px-4 py-3">Version / Size</th>
                        <th className="px-4 py-3">Uploaded By</th>
                        <th className="px-4 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {docs.map((doc) => (
                        <tr key={doc.id} className="hover:bg-white/[0.03] transition-colors">
                          <td className="px-4 py-3">
                            <div className="font-medium text-white">{doc.title}</div>
                            <div className="text-xs text-slate-400 font-mono">{doc.file_name}</div>
                          </td>
                          <td className="px-4 py-3">
                            <Link
                              to={`/projects/${doc.project_id}/workspace`}
                              className="inline-flex items-center gap-1.5 text-xs text-cyan-300 hover:underline"
                            >
                              <FolderKanban className="w-3.5 h-3.5" />
                              {doc.project_name}
                            </Link>
                          </td>
                          <td className="px-4 py-3">
                            <span className="px-2 py-0.5 rounded bg-white/[0.07] text-[11px] font-medium text-slate-200">
                              {doc.category || 'GENERAL'}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-300">
                            v{doc.current_version} · {formatBytes(doc.latest_version?.size_bytes)}
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-400">
                            {doc.uploaded_by_name}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={downloadingId === doc.id}
                                onClick={() => void handleDownload(doc, 'inline')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#070b14] border border-white/10 hover:border-blue-400 text-xs text-slate-200 transition"
                              >
                                <ExternalLink className="w-3 h-3" />
                                View
                              </button>
                              <button
                                type="button"
                                disabled={downloadingId === doc.id}
                                onClick={() => void handleDownload(doc, 'attachment')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-600/20 border border-blue-400/35 hover:bg-blue-600/35 text-xs text-blue-200 transition"
                              >
                                <Download className="w-3 h-3" />
                                Download
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
