import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CornerDownRight,
  Edit3,
  Heart,
  MessageCircle,
  Send,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { socialAPI, SpotlightCommentRecord, SpotlightPostRecord } from '../../lib/api';
import { SPOTLIGHT_CATEGORIES } from './CreatePostModal';

function relativeTime(iso?: string | null): string {
  if (!iso) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

function getInitials(name?: string) {
  if (!name) return 'Q';
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
}

export default function SpotlightPostCard({ post }: { post: SpotlightPostRecord }) {
  const queryClient = useQueryClient();

  // Optimistic Instagram-style Like state
  const [liked, setLiked] = useState(Boolean(post.liked_by_me));
  const [likesCount, setLikesCount] = useState(Number(post.likes_count || 0));
  const [heartBurst, setHeartBurst] = useState(false);
  const [likersOpen, setLikersOpen] = useState(false);

  // Comments state
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [newComment, setNewComment] = useState('');
  const [replyTo, setReplyTo] = useState<SpotlightCommentRecord | null>(null);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentText, setEditingCommentText] = useState('');

  // Post edit state
  const [editingPost, setEditingPost] = useState(false);
  const [editContent, setEditContent] = useState(post.content);
  const [editCategory, setEditCategory] = useState(post.category);

  // Lightbox & share feedback
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [sharedToast, setSharedToast] = useState(false);

  useEffect(() => {
    setLiked(Boolean(post.liked_by_me));
    setLikesCount(Number(post.likes_count || 0));
  }, [post.liked_by_me, post.likes_count]);

  const images = post.image_urls?.length ? post.image_urls : post.image_url ? [post.image_url] : [];

  const { data: commentsData, isLoading: loadingComments } = useQuery({
    queryKey: ['social', 'spotlight', 'comments', post.id],
    queryFn: () => socialAPI.listComments(post.id),
    enabled: commentsOpen,
    staleTime: 10_000,
  });

  const { data: likersData, isLoading: loadingLikers } = useQuery({
    queryKey: ['social', 'spotlight', 'likes', post.id],
    queryFn: () => socialAPI.listLikes(post.id),
    enabled: likersOpen,
    staleTime: 10_000,
  });

  const likeMutation = useMutation({
    mutationFn: () => socialAPI.toggleLike(post.id),
    onMutate: () => {
      const nextLiked = !liked;
      setLiked(nextLiked);
      setLikesCount((c) => Math.max(0, c + (nextLiked ? 1 : -1)));
    },
    onSuccess: (res) => {
      setLiked(res.liked);
      setLikesCount(res.likes_count);
      void queryClient.invalidateQueries({ queryKey: ['social', 'spotlight'] });
      if (likersOpen) {
        void queryClient.invalidateQueries({ queryKey: ['social', 'spotlight', 'likes', post.id] });
      }
    },
    onError: () => {
      setLiked(Boolean(post.liked_by_me));
      setLikesCount(Number(post.likes_count || 0));
    },
  });

  const triggerDoubleTapLike = () => {
    setHeartBurst(true);
    setTimeout(() => setHeartBurst(false), 650);
    if (!liked && !likeMutation.isPending) {
      likeMutation.mutate();
    }
  };

  const updatePostMutation = useMutation({
    mutationFn: () =>
      socialAPI.updateSpotlight(post.id, { content: editContent.trim(), category: editCategory }),
    onSuccess: () => {
      setEditingPost(false);
      void queryClient.invalidateQueries({ queryKey: ['social', 'spotlight'] });
    },
  });

  const deletePostMutation = useMutation({
    mutationFn: () => socialAPI.deleteSpotlight(post.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['social', 'spotlight'] });
    },
  });

  const addCommentMutation = useMutation({
    mutationFn: () =>
      socialAPI.createComment(post.id, {
        content: newComment.trim(),
        parent_id: replyTo?.id || null,
      }),
    onSuccess: () => {
      setNewComment('');
      setReplyTo(null);
      setCommentsOpen(true);
      void queryClient.invalidateQueries({ queryKey: ['social', 'spotlight', 'comments', post.id] });
      void queryClient.invalidateQueries({ queryKey: ['social', 'spotlight'] });
    },
  });

  const updateCommentMutation = useMutation({
    mutationFn: ({ id, text }: { id: string; text: string }) => socialAPI.updateComment(id, text),
    onSuccess: () => {
      setEditingCommentId(null);
      setEditingCommentText('');
      void queryClient.invalidateQueries({ queryKey: ['social', 'spotlight', 'comments', post.id] });
    },
  });

  const deleteCommentMutation = useMutation({
    mutationFn: (id: string) => socialAPI.deleteComment(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['social', 'spotlight', 'comments', post.id] });
      void queryClient.invalidateQueries({ queryKey: ['social', 'spotlight'] });
    },
  });

  const handleShare = () => {
    const shareUrl = `${window.location.origin}/dashboard/collaboration/spotlight#post-${post.id}`;
    void navigator.clipboard?.writeText(shareUrl);
    setSharedToast(true);
    setTimeout(() => setSharedToast(false), 2000);
  };

  const renderComment = (c: SpotlightCommentRecord, depth = 0) => (
    <div key={c.id} className={depth > 0 ? 'ml-7 pl-3 border-l border-[#25273a] mt-2' : 'mt-2.5'}>
      <div className="flex items-start gap-2.5 group">
        {c.user_avatar ? (
          <img src={c.user_avatar} alt={c.user_name} className="w-7 h-7 rounded-full object-cover shrink-0 mt-0.5" />
        ) : (
          <span className="w-7 h-7 rounded-full bg-[#a98ae8]/20 text-[#a98ae8] text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
            {getInitials(c.user_name)}
          </span>
        )}

        <div className="flex-1 min-w-0">
          {editingCommentId === c.id ? (
            <div className="flex items-center gap-1.5">
              <input
                value={editingCommentText}
                onChange={(e) => setEditingCommentText(e.target.value)}
                className="flex-1 rounded-md bg-[#101116] border border-[#25273a] px-2.5 py-1 text-xs text-slate-200"
              />
              <button
                type="button"
                onClick={() =>
                  editingCommentText.trim() &&
                  updateCommentMutation.mutate({ id: c.id, text: editingCommentText.trim() })
                }
                className="p-1 rounded bg-[#a98ae8] text-white"
              >
                <Check className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setEditingCommentId(null)}
                className="p-1 rounded bg-[#25273a] text-slate-300"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <p className="text-xs text-slate-200 leading-relaxed break-words">
              <span className="font-semibold text-white mr-1.5">{c.user_name}</span>
              <span className="text-slate-300 whitespace-pre-wrap">{c.content}</span>
            </p>
          )}

          <div className="mt-1 flex items-center gap-3 text-[10px] text-slate-500">
            <span>{relativeTime(c.created_at)}</span>
            {depth === 0 && (
              <button
                type="button"
                onClick={() => {
                  setReplyTo(c);
                  setCommentsOpen(true);
                }}
                className="font-semibold hover:text-[#a98ae8]"
              >
                Reply
              </button>
            )}
            {c.can_edit && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setEditingCommentId(c.id);
                    setEditingCommentText(c.content);
                  }}
                  className="hover:text-slate-200"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => deleteCommentMutation.mutate(c.id)}
                  className="hover:text-rose-400"
                >
                  Delete
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {(c.replies ?? []).map((rep) => renderComment(rep, depth + 1))}
    </div>
  );

  const visibleImages = images.slice(0, 4);
  const extraCount = Math.max(0, images.length - 4);

  return (
    <article
      id={`post-${post.id}`}
      className="bg-[#141520] border border-[#25273a] rounded-2xl overflow-hidden shadow-sm"
    >
      {/* Instagram-Style Header */}
      <div className="px-4 py-3.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {post.author_avatar ? (
            <img
              src={post.author_avatar}
              alt={post.author_name}
              className="w-9 h-9 rounded-full object-cover ring-2 ring-[#a98ae8]/60 shrink-0"
            />
          ) : (
            <div className="w-9 h-9 rounded-full bg-gradient-to-br from-[#a98ae8] to-fuchsia-600 text-white text-xs font-bold flex items-center justify-center shrink-0 ring-2 ring-[#a98ae8]/40">
              {getInitials(post.author_name)}
            </div>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs sm:text-sm font-semibold text-slate-100 truncate">
                {post.author_name}
              </span>
              <span className="text-[10px] text-slate-500">· {relativeTime(post.created_at)}</span>
            </div>
            <div className="text-[10px] uppercase tracking-wider text-slate-500">{post.author_role}</div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-gradient-to-r from-pink-500/20 to-[#a98ae8]/25 text-fuchsia-300 border border-fuchsia-500/30">
            {post.category}
          </span>
          {post.can_edit && (
            <>
              <button
                type="button"
                onClick={() => {
                  setEditContent(post.content);
                  setEditCategory(post.category);
                  setEditingPost((v) => !v);
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-[#25273a] hover:text-white"
                title="Edit post"
              >
                <Edit3 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={deletePostMutation.isPending}
                onClick={() => {
                  if (window.confirm('Delete this Spotlight post and its images?')) {
                    deletePostMutation.mutate();
                  }
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                title="Delete post"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Responsive Image Gallery with Instagram Double-Click Heart Burst */}
      {visibleImages.length > 0 && (
        <div
          onDoubleClick={triggerDoubleTapLike}
          className={`relative grid gap-1 bg-[#101116] border-y border-[#25273a] select-none ${
            visibleImages.length === 1 ? 'grid-cols-1' : 'grid-cols-2'
          }`}
        >
          {visibleImages.map((url, idx) => {
            const showOverflow = idx === 3 && extraCount > 0;
            return (
              <div
                key={`${url}-${idx}`}
                onClick={() => setLightboxIdx(idx)}
                className={`relative overflow-hidden cursor-pointer group ${
                  visibleImages.length === 1 ? 'max-h-[460px]' : 'aspect-[4/3]'
                }`}
              >
                <img
                  src={url}
                  alt={`${post.category} ${idx + 1}`}
                  className="w-full h-full object-cover group-hover:scale-[1.01] transition-transform"
                />
                {showOverflow && (
                  <div className="absolute inset-0 bg-black/65 flex items-center justify-center text-2xl font-bold text-white">
                    +{extraCount}
                  </div>
                )}
              </div>
            );
          })}

          {heartBurst && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/15">
              <Heart className="w-20 h-20 fill-pink-500 text-pink-500 drop-shadow-2xl animate-ping" />
            </div>
          )}
        </div>
      )}

      {/* Instagram-Style Action Row, Likes Count, Caption & Comments */}
      <div className="px-4 py-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <button
              type="button"
              disabled={likeMutation.isPending}
              onClick={() => likeMutation.mutate()}
              aria-label={liked ? 'Unlike post' : 'Like post'}
              className="group inline-flex items-center gap-1.5 text-slate-200 hover:text-pink-400 transition active:scale-90"
            >
              <Heart
                className={`w-5 h-5 transition-transform ${
                  liked ? 'fill-pink-500 text-pink-500 scale-110' : 'text-slate-300 group-hover:text-pink-400'
                }`}
              />
            </button>

            <button
              type="button"
              onClick={() => setCommentsOpen((v) => !v)}
              aria-label="Toggle comments"
              className="inline-flex items-center gap-1.5 text-slate-300 hover:text-[#a98ae8] transition"
            >
              <MessageCircle className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={handleShare}
              aria-label="Share post"
              className="inline-flex items-center gap-1.5 text-slate-300 hover:text-[#36c9c0] transition"
            >
              <Share2 className="w-5 h-5" />
              {sharedToast && <span className="text-[11px] text-[#36c9c0] font-medium">Copied!</span>}
            </button>
          </div>
        </div>

        {/* Clickable Likes Count (opens Liked By modal) */}
        <div className="flex items-center gap-3 text-xs">
          <button
            type="button"
            onClick={() => likesCount > 0 && setLikersOpen(true)}
            className={`font-semibold ${
              likesCount > 0 ? 'text-slate-100 hover:underline cursor-pointer' : 'text-slate-500 cursor-default'
            }`}
          >
            {likesCount === 1 ? '1 like' : `${likesCount} likes`}
          </button>
        </div>

        {/* Caption / Inline Post Editor */}
        {editingPost ? (
          <div className="space-y-2.5 bg-[#101116] border border-[#25273a] rounded-xl p-3">
            <select
              value={editCategory}
              onChange={(e) => setEditCategory(e.target.value)}
              className="rounded-md bg-[#141520] border border-[#25273a] px-2.5 py-1.5 text-xs text-slate-200"
            >
              {SPOTLIGHT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <textarea
              rows={3}
              value={editContent}
              onChange={(e) => setEditContent(e.target.value)}
              className="w-full rounded-md bg-[#141520] border border-[#25273a] p-2.5 text-xs text-slate-200"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingPost(false)}
                className="px-3 py-1 rounded bg-[#25273a] text-xs text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={updatePostMutation.isPending}
                onClick={() => updatePostMutation.mutate()}
                className="px-3 py-1 rounded bg-[#a98ae8] text-xs font-semibold text-white"
              >
                Save
              </button>
            </div>
          </div>
        ) : (
          post.content && (
            <p className="text-xs sm:text-[13px] text-slate-200 leading-relaxed whitespace-pre-line">
              <span className="font-semibold text-white mr-1.5">{post.author_name}</span>
              {post.content}
            </p>
          )
        )}

        {/* View All Comments Toggle */}
        {post.comments_count > 0 && (
          <button
            type="button"
            onClick={() => setCommentsOpen((v) => !v)}
            className="text-xs text-slate-400 hover:text-slate-200 font-medium"
          >
            {commentsOpen
              ? 'Hide comments'
              : `View all ${post.comments_count} ${post.comments_count === 1 ? 'comment' : 'comments'}`}
          </button>
        )}

        {/* Threaded Comments List */}
        {commentsOpen && (
          <div className="pt-2 border-t border-[#25273a]/70">
            {loadingComments ? (
              <div className="text-xs text-slate-500 py-2">Loading comments...</div>
            ) : (commentsData?.items ?? []).length === 0 ? (
              <div className="text-xs text-slate-500 py-1">No comments yet. Be the first!</div>
            ) : (
              <div>{(commentsData?.items ?? []).map((c) => renderComment(c, 0))}</div>
            )}
          </div>
        )}

        {/* Reply Indicator */}
        {replyTo && (
          <div className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-[#a98ae8]/10 border border-[#a98ae8]/30 text-[11px] text-[#a98ae8]">
            <span className="inline-flex items-center gap-1.5">
              <CornerDownRight className="w-3 h-3" />
              Replying to <strong>{replyTo.user_name}</strong>
            </span>
            <button type="button" onClick={() => setReplyTo(null)}>
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {/* Always-Visible Instagram-Style Inline Comment Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!newComment.trim() || addCommentMutation.isPending) return;
            addCommentMutation.mutate();
          }}
          className="pt-2.5 border-t border-[#25273a] flex items-center gap-2"
        >
          <input
            type="text"
            value={newComment}
            onChange={(e) => setNewComment(e.target.value)}
            placeholder={replyTo ? `Reply to ${replyTo.user_name}...` : 'Add a comment...'}
            className="flex-1 bg-transparent text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none py-1"
          />
          <button
            type="submit"
            disabled={!newComment.trim() || addCommentMutation.isPending}
            className="text-xs font-semibold text-[#a98ae8] hover:text-[#c4aff5] disabled:opacity-40 inline-flex items-center gap-1"
          >
            <span>Post</span>
            <Send className="w-3 h-3" />
          </button>
        </form>
      </div>

      {/* "Liked by" Modal */}
      {likersOpen && (
        <div
          onClick={() => setLikersOpen(false)}
          className="fixed inset-0 z-[60] bg-black/75 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-[#141520] border border-[#25273a] rounded-2xl overflow-hidden shadow-2xl"
          >
            <div className="px-4 py-3 border-b border-[#25273a] flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
                <Heart className="w-3.5 h-3.5 fill-pink-500 text-pink-500" />
                Likes ({likesCount})
              </span>
              <button type="button" onClick={() => setLikersOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-[#25273a]/70">
              {loadingLikers ? (
                <div className="p-6 text-center text-xs text-slate-500">Loading...</div>
              ) : (likersData?.items ?? []).length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">No likes yet.</div>
              ) : (
                (likersData?.items ?? []).map((u) => (
                  <div key={u.user_id} className="px-4 py-2.5 flex items-center gap-3">
                    {u.avatar_url ? (
                      <img src={u.avatar_url} alt={u.name} className="w-8 h-8 rounded-full object-cover" />
                    ) : (
                      <span className="w-8 h-8 rounded-full bg-[#a98ae8]/20 text-[#a98ae8] text-xs font-bold flex items-center justify-center">
                        {getInitials(u.name)}
                      </span>
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-200 truncate">{u.name}</div>
                      <div className="text-[10px] uppercase text-slate-500">{u.role}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Full-Screen Lightbox Image Viewer */}
      {lightboxIdx !== null && images[lightboxIdx] && (
        <div
          onClick={() => setLightboxIdx(null)}
          className="fixed inset-0 z-[60] bg-black/90 flex items-center justify-center p-4"
        >
          <button
            type="button"
            onClick={() => setLightboxIdx(null)}
            className="absolute top-4 right-4 p-2 rounded-full bg-white/10 text-white hover:bg-white/20"
          >
            <X className="w-5 h-5" />
          </button>

          {images.length > 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLightboxIdx((lightboxIdx - 1 + images.length) % images.length);
              }}
              className="absolute left-4 p-2.5 rounded-full bg-white/10 text-white hover:bg-white/20"
            >
              <ChevronLeft className="w-6 h-6" />
            </button>
          )}

          <img
            src={images[lightboxIdx]}
            alt="Full screen preview"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[85vh] max-w-[90vw] rounded-xl object-contain shadow-2xl"
          />

          {images.length > 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLightboxIdx((lightboxIdx + 1) % images.length);
              }}
              className="absolute right-4 p-2.5 rounded-full bg-white/10 text-white hover:bg-white/20"
            >
              <ChevronRight className="w-6 h-6" />
            </button>
          )}

          <div className="absolute bottom-5 text-xs font-mono text-slate-300 bg-black/60 px-3 py-1 rounded-full">
            {lightboxIdx + 1} / {images.length}
          </div>
        </div>
      )}
    </article>
  );
}
