import React, { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, Lock, Plus, Send, Upload, X } from 'lucide-react';
import DashboardLayout from '../../layouts/DashboardLayout';
import { MomentRecord, socialAPI } from '../../lib/api';

const MOMENT_CATEGORIES = [
  '',
  'Team Moments',
  'Team Celebration',
  'Project Achievement',
  'Appreciation',
  'Awards & Rewards',
  'Promotion',
  'Goal Achieved',
  'Motivation',
];

export default function MomentsPage() {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [selectedCat, setSelectedCat] = useState('');
  const [category, setCategory] = useState('Team Moments');
  const [caption, setCaption] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [activeMoment, setActiveMoment] = useState<MomentRecord | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['social', 'moments', selectedCat],
    queryFn: () => socialAPI.listMoments(selectedCat || undefined),
    staleTime: 15_000,
  });

  const uploadMutation = useMutation({
    mutationFn: (file: File) => socialAPI.uploadImage(file, 'moments'),
    onSuccess: (res) => {
      setUploadError(null);
      setImageUrl(res.image_url);
    },
    onError: (err: Error) => setUploadError(err.message || 'Image upload failed.'),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      socialAPI.createMoment({
        category,
        caption: caption.trim(),
        image_url: imageUrl.trim() || undefined,
      }),
    onSuccess: () => {
      setCaption('');
      setImageUrl('');
      setUploadError(null);
      void queryClient.invalidateQueries({ queryKey: ['social', 'moments'] });
    },
  });

  const stats = data?.stats ?? { total: 0, celebrations: 0, appreciations: 0 };
  const items = data?.items ?? [];

  return (
    <DashboardLayout title="My Moments">
      <div className="space-y-5">
        {/* Profile Header + Stats */}
        <div className="bg-[#141520] border border-[#25273a] rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-200 flex items-center gap-2">
              <Camera className="w-4 h-4 text-[#a98ae8]" />
              My Moments Gallery
            </h2>
            <p className="text-xs text-slate-400 mt-1 flex items-center gap-1.5">
              <Lock className="w-3 h-3 text-slate-500" />
              Your personal highlights are private — only you can view them.
            </p>
          </div>
          <div className="flex items-center gap-6 text-center">
            <div>
              <div className="text-lg font-bold font-mono text-slate-200">{stats.total}</div>
              <div className="text-[10px] uppercase text-slate-400">Moments</div>
            </div>
            <div>
              <div className="text-lg font-bold font-mono text-[#a98ae8]">{stats.celebrations}</div>
              <div className="text-[10px] uppercase text-slate-400">Celebrations</div>
            </div>
            <div>
              <div className="text-lg font-bold font-mono text-emerald-400">{stats.appreciations}</div>
              <div className="text-[10px] uppercase text-slate-400">Appreciations</div>
            </div>
          </div>
        </div>

        {/* Upload Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!caption.trim()) return;
            createMutation.mutate();
          }}
          className="bg-[#141520] border border-[#25273a] rounded-lg p-4 space-y-3"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
            <Plus className="w-3.5 h-3.5 text-[#a98ae8]" />
            Add a Private Moment
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-slate-200"
            >
              {MOMENT_CATEGORIES.filter(Boolean).map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) uploadMutation.mutate(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={uploadMutation.isPending}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-[#101116] border border-[#25273a] hover:border-[#a98ae8] text-xs text-slate-200 disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5 text-[#a98ae8]" />
              <span>{uploadMutation.isPending ? 'Uploading to S3...' : 'Upload Photo'}</span>
            </button>

            <input
              type="text"
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              placeholder="Or paste photo URL..."
              className="flex-1 min-w-[180px] rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-slate-200 placeholder:text-slate-500"
            />
          </div>

          {uploadError && (
            <div className="p-2 rounded bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              {uploadError}
            </div>
          )}

          {imageUrl && (
            <div className="relative inline-block">
              <img
                src={imageUrl}
                alt="Moment preview"
                className="max-h-36 rounded-md border border-[#25273a] object-cover"
              />
              <button
                type="button"
                onClick={() => setImageUrl('')}
                className="absolute top-1.5 right-1.5 p-1 rounded-full bg-black/70 text-white"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          <div className="flex gap-2">
            <input
              type="text"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Capture a milestone, appreciation note, or proud engineering win..."
              className="flex-1 rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-slate-200 placeholder:text-slate-500"
            />
            <button
              type="submit"
              disabled={createMutation.isPending || uploadMutation.isPending || !caption.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#a98ae8] hover:bg-[#9a78e0] text-white text-xs font-semibold disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              Save
            </button>
          </div>
        </form>

        {/* Category Filter */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {MOMENT_CATEGORIES.map((c) => (
            <button
              key={c || 'all'}
              type="button"
              onClick={() => setSelectedCat(c)}
              className={`px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap border ${
                selectedCat === c
                  ? 'bg-[#a98ae8] border-[#a98ae8] text-white'
                  : 'bg-[#141520] border-[#25273a] text-slate-400 hover:text-slate-200'
              }`}
            >
              {c || 'All'}
            </button>
          ))}
        </div>

        {/* Masonry-Style Gallery */}
        {isLoading ? (
          <div className="p-8 text-center text-xs text-slate-500 bg-[#141520] border border-[#25273a] rounded-lg">
            Loading moments...
          </div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500 bg-[#141520] border border-dashed border-[#25273a] rounded-lg">
            No moments saved yet. Capture your first milestone above!
          </div>
        ) : (
          <div className="columns-1 sm:columns-2 lg:columns-3 gap-4 space-y-4">
            {items.map((m) => (
              <div
                key={m.id}
                onClick={() => setActiveMoment(m)}
                className="break-inside-avoid cursor-pointer bg-[#141520] border border-[#25273a] hover:border-[#a98ae8]/60 rounded-lg overflow-hidden transition-colors"
              >
                {m.image_url && (
                  <img
                    src={m.image_url}
                    alt={m.category}
                    className="w-full object-cover border-b border-[#25273a]"
                  />
                )}
                <div className="p-4 space-y-2">
                  <span className="inline-block px-2 py-0.5 rounded text-[10px] font-medium bg-[#a98ae8]/15 text-[#a98ae8] border border-[#a98ae8]/30">
                    {m.category}
                  </span>
                  <p className="text-xs text-slate-200 leading-relaxed">{m.caption}</p>
                  {m.created_at && (
                    <div className="text-[10px] text-slate-500">
                      {new Date(m.created_at).toLocaleDateString()}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Lightbox Modal */}
      {activeMoment && (
        <div
          onClick={() => setActiveMoment(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl bg-[#141520] border border-[#25273a] rounded-xl overflow-hidden shadow-2xl"
          >
            <div className="px-5 py-3.5 border-b border-[#25273a] flex items-center justify-between">
              <span className="px-2.5 py-0.5 rounded text-[11px] font-medium bg-[#a98ae8]/15 text-[#a98ae8] border border-[#a98ae8]/30">
                {activeMoment.category}
              </span>
              <button
                type="button"
                onClick={() => setActiveMoment(null)}
                className="text-slate-400 hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {activeMoment.image_url && (
              <img
                src={activeMoment.image_url}
                alt={activeMoment.category}
                className="w-full max-h-[60vh] object-contain bg-[#101116] border-b border-[#25273a]"
              />
            )}
            <div className="p-5 space-y-2">
              <p className="text-sm text-slate-200 leading-relaxed">{activeMoment.caption}</p>
              {activeMoment.created_at && (
                <div className="text-[11px] text-slate-500">
                  Saved on {new Date(activeMoment.created_at).toLocaleString()}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
