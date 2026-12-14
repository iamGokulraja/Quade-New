import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Download,
  ExternalLink,
  FileText,
  FolderKanban,
  Search,
  RefreshCw,
} from 'lucide-react';
import DashboardLayout from '../../layouts/DashboardLayout';
import { documentsCenterAPI, CompanyDocumentItem } from '../../lib/api';

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function DocumentsPage() {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('ALL');
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['documents', 'center', category],
    queryFn: () =>
      documentsCenterAPI.listAll({
        category: category === 'ALL' ? undefined : category,
      }),
    staleTime: 20_000,
  });

  const docs = useMemo(() => {
    const items = data?.documents || [];
    const term = search.trim().toLowerCase();
    if (!term) return items;
    return items.filter(
      (d) =>
        d.title.toLowerCase().includes(term) ||
        d.file_name.toLowerCase().includes(term) ||
        d.project_name.toLowerCase().includes(term) ||
        (d.category || '').toLowerCase().includes(term)
    );
  }, [data?.documents, search]);

  const categories = data?.categories || [];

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
    <DashboardLayout title="Documents Center">
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <FileText className="w-5 h-5 text-[#a98ae8]" />
              Company &amp; Project Documents
            </h2>
            <p className="text-sm text-slate-400 mt-1">
              Centralized library of drawings, specifications, and project deliverables stored in AWS S3.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refetch()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#141520] border border-[#25273a] hover:border-[#a98ae8]/50 text-xs font-medium text-slate-200"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-col sm:flex-row gap-3 bg-[#141520] border border-[#25273a] rounded-xl p-4">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by document title, filename, project, or category..."
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#0d0e17] border border-[#25273a] focus:border-[#a98ae8] text-sm text-white placeholder-slate-500 focus:outline-none"
            />
          </div>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="px-3 py-2 rounded-lg bg-[#0d0e17] border border-[#25273a] text-sm text-slate-200 focus:border-[#a98ae8] focus:outline-none"
          >
            <option value="ALL">All Categories</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
            {errorMsg}
          </div>
        )}

        {/* Table */}
        <div className="bg-[#141520] border border-[#25273a] rounded-xl overflow-hidden">
          {isLoading ? (
            <div className="p-10 text-center text-sm text-slate-400">Loading documents...</div>
          ) : docs.length === 0 ? (
            <div className="p-12 text-center">
              <FileText className="w-10 h-10 text-slate-600 mx-auto mb-3" />
              <div className="text-sm font-medium text-slate-300">No documents found</div>
              <p className="text-xs text-slate-500 mt-1">
                Upload drawings or specifications inside any Project Workspace to see them here.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-[#10111a] border-b border-[#25273a] text-[11px] uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Document</th>
                    <th className="px-4 py-3">Project</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3">Version / Size</th>
                    <th className="px-4 py-3">Uploaded By</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#25273a]">
                  {docs.map((doc) => (
                    <tr key={doc.id} className="hover:bg-[#1a1c2b]/60 transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-medium text-white">{doc.title}</div>
                        <div className="text-xs text-slate-400 font-mono">{doc.file_name}</div>
                      </td>
                      <td className="px-4 py-3">
                        <Link
                          to={`/projects/${doc.project_id}/workspace`}
                          className="inline-flex items-center gap-1.5 text-xs text-[#cbb5f5] hover:underline"
                        >
                          <FolderKanban className="w-3.5 h-3.5" />
                          {doc.project_name}
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        <span className="px-2 py-0.5 rounded bg-[#25273a] text-[11px] font-medium text-slate-200">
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
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0d0e17] border border-[#25273a] hover:border-[#a98ae8] text-xs text-slate-200"
                          >
                            <ExternalLink className="w-3 h-3" />
                            View
                          </button>
                          <button
                            type="button"
                            disabled={downloadingId === doc.id}
                            onClick={() => void handleDownload(doc, 'attachment')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#a98ae8]/15 border border-[#a98ae8]/35 hover:bg-[#a98ae8]/25 text-xs text-[#e6dcff]"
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
      </div>
    </DashboardLayout>
  );
}
