import React, { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ImagePlus, Send, Sparkles, Upload, X } from 'lucide-react';
import { socialAPI } from '../../lib/api';

export const SPOTLIGHT_CATEGORIES = [
  'Company Events',
  'Employee Achievements',
  'Promotions',
  'Team Activities',
  'Celebrations',
  'Work Anniversaries',
  'Company Memories',
  'General Updates',
];

const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_IMAGES = 10;

interface CreatePostModalProps {
  open: boolean;
  onClose: () => void;
  initialImageUrl?: string;
}

export default function CreatePostModal({ open, onClose, initialImageUrl }: CreatePostModalProps) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [category, setCategory] = useState('Employee Achievements');
  const [content, setContent] = useState('');
  const [imageUrls, setImageUrls] = useState<string[]>(initialImageUrl ? [initialImageUrl] : []);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: () =>
      socialAPI.createSpotlight({
        category,
        content: content.trim(),
        image_urls: imageUrls,
      }),
    onSuccess: () => {
      setContent('');
      setImageUrls([]);
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['social', 'spotlight'] });
      onClose();
    },
    onError: (err: Error) => setError(err.message || 'Could not publish post.'),
  });

  if (!open) return null;

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setError(null);
    const files = Array.from(fileList);
    if (imageUrls.length + files.length > MAX_IMAGES) {
      setError(`Maximum ${MAX_IMAGES} images allowed per post.`);
      return;
    }

    setUploading(true);
    try {
      const uploaded: string[] = [];
      for (const file of files) {
        if (!ALLOWED_TYPES.has(file.type.toLowerCase())) {
          throw new Error(`Unsupported file type: ${file.name}. Use JPG, PNG, WebP, or GIF.`);
        }
        if (file.size > MAX_BYTES) {
          throw new Error(`${file.name} exceeds the 5 MB limit.`);
        }
        const res = await socialAPI.uploadImage(file, 'spotlight', category);
        uploaded.push(res.image_url);
      }
      setImageUrls((prev) => [...prev, ...uploaded]);
      void queryClient.invalidateQueries({ queryKey: ['social', 'spotlight', 'files'] });
    } catch (err: any) {
      setError(err?.message || 'Image upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const canSubmit = (content.trim().length > 0 || imageUrls.length > 0) && !uploading && !createMutation.isPending;

  return (
    <div
      onClick={() => !uploading && !createMutation.isPending && onClose()}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl bg-[#141520] border border-[#25273a] rounded-2xl shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[#25273a] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#a98ae8]" />
            <h3 className="text-sm font-semibold text-slate-100">Create Spotlight Post</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:bg-[#25273a] hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (canSubmit) createMutation.mutate();
          }}
          className="p-5 space-y-4"
        >
          <div>
            <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1.5">
              Category
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full rounded-lg bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#a98ae8]"
            >
              {SPOTLIGHT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <textarea
              rows={4}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Share an update..."
              className="w-full rounded-lg bg-[#101116] border border-[#25273a] p-3 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-[#a98ae8]"
            />
          </div>

          {/* Drag & Drop S3 Image Upload Zone (max 10 images, < 5MB each) */}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp,image/gif"
            className="hidden"
            onChange={(e) => {
              void handleFiles(e.target.files);
              e.target.value = '';
            }}
          />

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              void handleFiles(e.dataTransfer.files);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`p-5 rounded-xl border-2 border-dashed text-center cursor-pointer transition ${
              dragOver
                ? 'border-[#a98ae8] bg-[#a98ae8]/10'
                : 'border-[#25273a] bg-[#101116] hover:border-[#a98ae8]/60'
            }`}
          >
            <div className="flex flex-col items-center gap-1.5">
              {uploading ? (
                <Upload className="w-5 h-5 text-[#a98ae8] animate-bounce" />
              ) : (
                <ImagePlus className="w-5 h-5 text-[#a98ae8]" />
              )}
              <p className="text-xs text-slate-300 font-medium">
                {uploading
                  ? 'Uploading to S3 spotlight/ folder...'
                  : `Drag & drop or click to add photos (${imageUrls.length}/${MAX_IMAGES})`}
              </p>
              <p className="text-[10px] text-slate-500">JPG, PNG, WebP, GIF · Max 5 MB per image</p>
            </div>
          </div>

          {imageUrls.length > 0 && (
            <div className="grid grid-cols-4 sm:grid-cols-5 gap-2">
              {imageUrls.map((url, idx) => (
                <div
                  key={`${url}-${idx}`}
                  className="relative aspect-square rounded-lg overflow-hidden border border-[#25273a] bg-[#101116]"
                >
                  <img src={url} alt={`Preview ${idx + 1}`} className="w-full h-full object-cover" />
                  <button
                    type="button"
                    onClick={() => setImageUrls((prev) => prev.filter((_, i) => i !== idx))}
                    className="absolute top-1 right-1 p-1 rounded-full bg-black/75 text-white hover:bg-rose-600"
                    title="Remove image"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {error && (
            <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#25273a]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-[#101116] border border-[#25273a] text-slate-300 text-xs font-medium hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-[#a98ae8] hover:bg-[#9a78e0] text-white text-xs font-semibold disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{createMutation.isPending ? 'Publishing...' : 'Publish Post'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
