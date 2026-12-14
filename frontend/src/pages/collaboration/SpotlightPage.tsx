import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Award,
  CalendarDays,
  FolderOpen,
  Heart,
  ImagePlus,
  LayoutGrid,
  Megaphone,
  PartyPopper,
  Search,
  Sparkles,
  Trash2,
  TrendingUp,
  Trophy,
  Users,
} from 'lucide-react';
import DashboardLayout from '../../layouts/DashboardLayout';
import CreatePostModal from '../../components/spotlight/CreatePostModal';
import SpotlightPostCard from '../../components/spotlight/SpotlightPostCard';
import SpotlightSidebar from '../../components/spotlight/SpotlightSidebar';
import { authAPI, socialAPI, SpotlightFolderFile } from '../../lib/api';

const CATEGORY_RAIL = [
  { key: '', label: 'All', icon: LayoutGrid },
  { key: 'Company Events', label: 'Events', icon: CalendarDays },
  { key: 'Employee Achievements', label: 'Achievements', icon: Trophy },
  { key: 'Promotions', label: 'Promotions', icon: TrendingUp },
  { key: 'Team Activities', label: 'Team', icon: Users },
  { key: 'Celebrations', label: 'Celebrations', icon: PartyPopper },
  { key: 'Work Anniversaries', label: 'Anniversaries', icon: Award },
  { key: 'Company Memories', label: 'Memories', icon: Heart },
  { key: 'General Updates', label: 'Updates', icon: Megaphone },
];

export default function SpotlightPage() {
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<'feed' | 'folder'>('feed');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [searchQ, setSearchQ] = useState('');
  const [onlyMine, setOnlyMine] = useState(false);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest');
  const [pageSize, setPageSize] = useState(10);
  const [composerOpen, setComposerOpen] = useState(false);
  const [prefillImage, setPrefillImage] = useState<string | undefined>(undefined);

  const { data: me } = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: () => authAPI.me(),
    staleTime: 60_000,
  });

  const { data: feedData, isLoading } = useQuery({
    queryKey: ['social', 'spotlight', selectedCategory, searchQ, onlyMine, me?.id, dateFrom, dateTo, sort, pageSize],
    queryFn: () =>
      socialAPI.listSpotlight({
        skip: 0,
        limit: pageSize,
        category: selectedCategory || undefined,
        q: searchQ.trim() || undefined,
        author_id: onlyMine && me?.id ? me.id : undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        sort,
      }),
    staleTime: 15_000,
  });

  const { data: folderData, isLoading: loadingFolder } = useQuery({
    queryKey: ['social', 'spotlight', 'files'],
    queryFn: () => socialAPI.listSpotlightFiles(),
    enabled: activeTab === 'folder',
    staleTime: 15_000,
  });

  const deleteFileMutation = useMutation({
    mutationFn: (s3Key: string) => socialAPI.deleteSpotlightFile(s3Key),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['social', 'spotlight', 'files'] });
    },
  });

  const posts = feedData?.items ?? [];
  const hasMore = Boolean(feedData?.has_more);
  const folderFiles: SpotlightFolderFile[] = folderData?.items ?? [];
  const hasActiveFilters = Boolean(selectedCategory || searchQ.trim() || onlyMine || dateFrom || dateTo);

  const clearFilters = () => {
    setSelectedCategory('');
    setSearchQ('');
    setOnlyMine(false);
    setDateFrom('');
    setDateTo('');
  };

  return (
    <DashboardLayout title="QUADE Spotlight">
      <div className="max-w-6xl mx-auto space-y-5">
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold bg-gradient-to-r from-[#a98ae8] via-fuchsia-400 to-[#36c9c0] bg-clip-text text-transparent flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-[#a98ae8]" />
              QUADE Spotlight
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Wins, celebrations, and milestones stored in the isolated <span className="font-mono text-[#a98ae8]">spotlight/</span> S3 folder.
            </p>
          </div>

          <div className="flex items-center gap-1.5 bg-[#141520] border border-[#25273a] rounded-lg p-1">
            <button
              type="button"
              onClick={() => setActiveTab('feed')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                activeTab === 'feed' ? 'bg-[#a98ae8] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Feed ({feedData?.total ?? posts.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('folder')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                activeTab === 'folder' ? 'bg-[#a98ae8] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5" />
              Spotlight Folder
            </button>
          </div>
        </div>

        {activeTab === 'folder' ? (
          <div className="bg-[#141520] border border-[#25273a] rounded-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#25273a] flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-200">
                Dedicated S3 Folder: <span className="font-mono text-[#a98ae8]">spotlight/</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setPrefillImage(undefined);
                  setComposerOpen(true);
                }}
                className="px-3 py-1.5 rounded-lg bg-[#a98ae8] hover:bg-[#9a78e0] text-white text-xs font-semibold"
              >
                + Upload via New Post
              </button>
            </div>
            {loadingFolder ? (
              <div className="p-8 text-center text-xs text-slate-500">Loading spotlight/ files...</div>
            ) : folderFiles.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500">No files in spotlight/ yet.</div>
            ) : (
              <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {folderFiles.map((f) => (
                  <div key={f.s3_key} className="bg-[#101116] border border-[#25273a] rounded-xl overflow-hidden">
                    <img src={f.preview_url} alt={f.file_name} className="h-36 w-full object-cover border-b border-[#25273a]" />
                    <div className="p-3 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-200 truncate">{f.file_name}</div>
                        <div className="text-[10px] font-mono text-slate-500 truncate">{f.s3_key}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => deleteFileMutation.mutate(f.s3_key)}
                        className="p-1.5 rounded bg-rose-500/10 text-rose-300 border border-rose-500/30 hover:bg-rose-500/20"
                        title="Delete file"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          /* 2-Column Desktop Layout (grid-cols-12 gap-6) */
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Column (col-span-8): Category Rail + Composer + Feed */}
            <main className="lg:col-span-8 space-y-5 min-w-0">
              {/* Circular Gradient-Ring Category Rail */}
              <div className="flex items-center gap-3 overflow-x-auto pb-2">
                {CATEGORY_RAIL.map((cat) => {
                  const Icon = cat.icon;
                  const active = selectedCategory === cat.key;
                  return (
                    <button
                      key={cat.key || 'all'}
                      type="button"
                      onClick={() => setSelectedCategory(cat.key)}
                      className="flex flex-col items-center gap-1.5 shrink-0 group"
                    >
                      <div
                        className={`p-[2px] rounded-full transition ${
                          active
                            ? 'bg-gradient-to-tr from-[#a98ae8] via-fuchsia-500 to-[#36c9c0] shadow-lg shadow-[#a98ae8]/25'
                            : 'bg-[#25273a] group-hover:bg-[#a98ae8]/50'
                        }`}
                      >
                        <div
                          className={`w-12 h-12 rounded-full flex items-center justify-center transition ${
                            active ? 'bg-[#1a1b26] text-[#a98ae8]' : 'bg-[#141520] text-slate-400 group-hover:text-slate-200'
                          }`}
                        >
                          <Icon className="w-5 h-5" />
                        </div>
                      </div>
                      <span
                        className={`text-[10px] font-medium whitespace-nowrap ${
                          active ? 'text-[#a98ae8]' : 'text-slate-400'
                        }`}
                      >
                        {cat.label}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Quick Composer Bar */}
              <div className="bg-[#141520] border border-[#25273a] rounded-2xl p-4 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setPrefillImage(undefined);
                    setComposerOpen(true);
                  }}
                  className="flex-1 rounded-full bg-[#101116] border border-[#25273a] hover:border-[#a98ae8]/60 px-4 py-2.5 text-left text-xs text-slate-400 hover:text-slate-200 transition"
                >
                  Share an update with the team, {me?.name?.split(' ')[0] || 'there'}...
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPrefillImage(undefined);
                    setComposerOpen(true);
                  }}
                  className="w-10 h-10 rounded-full bg-gradient-to-br from-[#a98ae8] to-fuchsia-600 text-white flex items-center justify-center shadow-lg hover:brightness-110 shrink-0"
                  title="Add photos"
                >
                  <ImagePlus className="w-4 h-4" />
                </button>
              </div>

              {/* Search Bar */}
              <div className="relative">
                <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQ}
                  onChange={(e) => setSearchQ(e.target.value)}
                  placeholder="Search Spotlight posts or authors..."
                  className="w-full rounded-full bg-[#141520] border border-[#25273a] pl-10 pr-4 py-2.5 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-[#a98ae8]"
                />
              </div>

              {/* Posts Feed */}
              {isLoading ? (
                <div className="bg-[#141520] border border-[#25273a] rounded-2xl p-10 text-center text-xs text-slate-500">
                  Loading Spotlight feed...
                </div>
              ) : posts.length === 0 ? (
                <div className="bg-[#141520] border border-dashed border-[#25273a] rounded-2xl p-10 text-center space-y-2">
                  <Megaphone className="w-6 h-6 text-slate-600 mx-auto" />
                  <p className="text-xs text-slate-400">
                    {hasActiveFilters ? 'No Spotlight posts match your filters.' : 'No Spotlight posts yet. Share the first win!'}
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {posts.map((post) => (
                    <SpotlightPostCard key={post.id} post={post} />
                  ))}

                  {hasMore && (
                    <button
                      type="button"
                      onClick={() => setPageSize((s) => s + 10)}
                      className="w-full py-2.5 rounded-xl bg-[#141520] border border-[#25273a] hover:border-[#a98ae8] text-xs font-semibold text-slate-300 hover:text-white transition"
                    >
                      Load More Posts
                    </button>
                  )}
                </div>
              )}
            </main>

            {/* Right Column (col-span-4): Sticky Profile & Filters Sidebar */}
            <div className="lg:col-span-4">
              <SpotlightSidebar
                me={me as any}
                onlyMine={onlyMine}
                onToggleMine={setOnlyMine}
                dateFrom={dateFrom}
                dateTo={dateTo}
                onDateFromChange={setDateFrom}
                onDateToChange={setDateTo}
                sort={sort}
                onSortChange={setSort}
                hasActiveFilters={hasActiveFilters}
                onClearFilters={clearFilters}
                onOpenCreate={() => {
                  setPrefillImage(undefined);
                  setComposerOpen(true);
                }}
              />
            </div>
          </div>
        )}
      </div>

      <CreatePostModal
        open={composerOpen}
        onClose={() => setComposerOpen(false)}
        initialImageUrl={prefillImage}
      />
    </DashboardLayout>
  );
}
