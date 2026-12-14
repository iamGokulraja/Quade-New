import React, { useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Camera, Filter, Plus, User } from 'lucide-react';
import { profileAPI } from '../../lib/api';

interface SpotlightSidebarProps {
  me?: { id: string; name: string; role: string; avatar_url?: string | null } | null;
  onlyMine: boolean;
  onToggleMine: (mine: boolean) => void;
  dateFrom: string;
  dateTo: string;
  onDateFromChange: (v: string) => void;
  onDateToChange: (v: string) => void;
  sort: 'newest' | 'oldest';
  onSortChange: (v: 'newest' | 'oldest') => void;
  hasActiveFilters: boolean;
  onClearFilters: () => void;
  onOpenCreate: () => void;
}

export default function SpotlightSidebar({
  me,
  onlyMine,
  onToggleMine,
  dateFrom,
  dateTo,
  onDateFromChange,
  onDateToChange,
  sort,
  onSortChange,
  hasActiveFilters,
  onClearFilters,
  onOpenCreate,
}: SpotlightSidebarProps) {
  const queryClient = useQueryClient();
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  const avatarMutation = useMutation({
    mutationFn: (file: File) => profileAPI.uploadAvatar(file),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
      void queryClient.invalidateQueries({ queryKey: ['social', 'spotlight'] });
    },
  });

  return (
    <aside className="space-y-4 lg:sticky lg:top-6">
      {/* Profile Card */}
      <div className="bg-[#141520] border border-[#25273a] rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-3">
          <div className="relative shrink-0">
            {me?.avatar_url ? (
              <img
                src={me.avatar_url}
                alt={me.name}
                className="w-12 h-12 rounded-full object-cover ring-2 ring-[#a98ae8]"
              />
            ) : (
              <div className="w-12 h-12 rounded-full bg-gradient-to-br from-[#a98ae8] to-fuchsia-600 text-white flex items-center justify-center">
                <User className="w-5 h-5" />
              </div>
            )}
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) avatarMutation.mutate(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={avatarMutation.isPending}
              onClick={() => avatarInputRef.current?.click()}
              className="absolute -bottom-1 -right-1 p-1 rounded-full bg-[#a98ae8] hover:bg-[#9a78e0] text-white shadow"
              title="Edit Avatar"
            >
              <Camera className="w-3 h-3" />
            </button>
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-100 truncate">{me?.name || 'Team Member'}</div>
            <div className="text-[10px] uppercase tracking-wider text-[#a98ae8] font-semibold">
              {me?.role || 'STAFF'}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenCreate}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#a98ae8] hover:bg-[#9a78e0] text-white text-xs font-semibold shadow-lg transition"
        >
          <Plus className="w-4 h-4" />
          <span>Create Post</span>
        </button>
      </div>

      {/* Filters Card */}
      <div className="bg-[#141520] border border-[#25273a] rounded-2xl p-4 space-y-3.5">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
            <Filter className="w-3.5 h-3.5 text-[#a98ae8]" />
            Feed Filters
          </span>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={onClearFilters}
              className="text-[11px] font-semibold text-fuchsia-400 hover:text-fuchsia-300"
            >
              Clear
            </button>
          )}
        </div>

        <div className="flex gap-1 rounded-xl bg-[#101116] border border-[#25273a] p-1">
          <button
            type="button"
            onClick={() => onToggleMine(false)}
            className={`flex-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
              !onlyMine ? 'bg-[#a98ae8] text-white' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            All Posts
          </button>
          <button
            type="button"
            onClick={() => onToggleMine(true)}
            className={`flex-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
              onlyMine ? 'bg-[#a98ae8] text-white' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            My Posts
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[10px] text-slate-500 mb-1">From</label>
            <input
              type="date"
              value={dateFrom}
              max={dateTo || undefined}
              onChange={(e) => onDateFromChange(e.target.value)}
              className="w-full rounded-lg bg-[#101116] border border-[#25273a] px-2 py-1.5 text-[11px] text-slate-200"
            />
          </div>
          <div>
            <label className="block text-[10px] text-slate-500 mb-1">To</label>
            <input
              type="date"
              value={dateTo}
              min={dateFrom || undefined}
              onChange={(e) => onDateToChange(e.target.value)}
              className="w-full rounded-lg bg-[#101116] border border-[#25273a] px-2 py-1.5 text-[11px] text-slate-200"
            />
          </div>
        </div>

        <div>
          <label className="block text-[10px] text-slate-500 mb-1">Sort Order</label>
          <select
            value={sort}
            onChange={(e) => onSortChange(e.target.value as 'newest' | 'oldest')}
            className="w-full rounded-lg bg-[#101116] border border-[#25273a] px-2.5 py-1.5 text-xs text-slate-200"
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
        </div>
      </div>
    </aside>
  );
}
