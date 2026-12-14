import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Briefcase,
  Building2,
  Cake,
  Calendar,
  Camera,
  CheckCircle2,
  Hash,
  Lock,
  Mail,
  MapPin,
  Moon,
  Pencil,
  Phone,
  Save,
  Sun,
  User,
  X,
} from 'lucide-react';
import DashboardLayout from '../layouts/DashboardLayout';
import { authAPI, profileAPI, tokenManager } from '../lib/api';

function formatRoleLabel(raw?: string | null): string {
  if (!raw) return 'Member';
  return raw
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatJoinedDate(iso?: string | null): { dateLabel: string; tenureLabel: string } {
  if (!iso) return { dateLabel: 'Not added yet', tenureLabel: '' };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { dateLabel: 'Not added yet', tenureLabel: '' };

  const dateLabel = d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  const now = new Date();
  const diffMonths = Math.max(
    0,
    (now.getFullYear() - d.getFullYear()) * 12 + (now.getMonth() - d.getMonth())
  );
  let tenureLabel = 'Joined recently';
  if (diffMonths >= 12) {
    const yrs = Math.floor(diffMonths / 12);
    tenureLabel = `${yrs} ${yrs === 1 ? 'year' : 'years'} with QUADE`;
  } else if (diffMonths >= 1) {
    tenureLabel = `${diffMonths} ${diffMonths === 1 ? 'month' : 'months'} with QUADE`;
  }
  return { dateLabel, tenureLabel };
}

function formatDob(raw?: string | null): string {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export default function ProfilePage() {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const { data: me, isLoading } = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: () => authAPI.me(),
    staleTime: 15_000,
  });

  const [isEditing, setIsEditing] = useState(false);
  const [name, setName] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [bio, setBio] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [themePref, setThemePref] = useState<'dark' | 'light'>(() => {
    return (localStorage.getItem('quade_theme') as 'dark' | 'light') || 'dark';
  });
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (me) {
      setName(me.name || '');
      setDateOfBirth(me.date_of_birth || '');
      setPhone(me.phone || '');
      setCity(me.city || '');
      setBio(me.bio || '');
      setAvatarUrl(me.avatar_url || '');
    }
  }, [me]);

  const applyTheme = (next: 'dark' | 'light') => {
    setThemePref(next);
    localStorage.setItem('quade_theme', next);
    document.documentElement.classList.toggle('dark', next === 'dark');
  };

  const saveMutation = useMutation({
    mutationFn: () =>
      profileAPI.updateMe({
        name: name.trim() || undefined,
        phone: phone.trim() || undefined,
        bio: bio.trim(),
        date_of_birth: dateOfBirth.trim(),
        city: city.trim(),
      }),
    onSuccess: (updated) => {
      setError(null);
      setIsEditing(false);
      if (updated.name) tokenManager.setUserName(updated.name);
      setSavedMsg('Profile updated successfully.');
      void queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
      window.setTimeout(() => setSavedMsg(null), 3500);
    },
    onError: (err: Error) => {
      setError(err.message || 'Could not update profile.');
    },
  });

  const avatarMutation = useMutation({
    mutationFn: (file: File) => profileAPI.uploadAvatar(file),
    onSuccess: (res) => {
      setError(null);
      setAvatarUrl(res.avatar_url);
      setSavedMsg('Profile photo updated.');
      void queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
      window.setTimeout(() => setSavedMsg(null), 3500);
    },
    onError: (err: Error) => {
      setError(err.message || 'Could not upload profile photo.');
    },
  });

  const handleCancelEdit = () => {
    setIsEditing(false);
    setError(null);
    if (me) {
      setName(me.name || '');
      setDateOfBirth(me.date_of_birth || '');
      setPhone(me.phone || '');
      setCity(me.city || '');
      setBio(me.bio || '');
    }
  };

  const displayName = me?.name || name || 'User';
  const roleLabel = formatRoleLabel(me?.role || tokenManager.getUserRole());
  const initials =
    displayName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('') || 'U';
  const joined = formatJoinedDate(me?.created_at);

  return (
    <DashboardLayout title="My Profile">
      <div className="max-w-6xl mx-auto space-y-5">
        {savedMsg && (
          <div className="flex items-center gap-2 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{savedMsg}</span>
          </div>
        )}
        {error && (
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
            {error}
          </div>
        )}

        {/* Top Profile Header Card */}
        <div className="bg-[#141520] border border-[#25273a] rounded-2xl px-6 py-5 flex flex-wrap items-center justify-between gap-4 shadow-lg">
          <div className="flex items-center gap-5">
            <div className="relative shrink-0">
              {avatarUrl ? (
                <img
                  src={avatarUrl}
                  alt={displayName}
                  className="w-20 h-20 rounded-full object-cover border-2 border-[#25273a]"
                />
              ) : (
                <div className="w-20 h-20 rounded-full bg-gradient-to-br from-rose-500 via-amber-400 to-indigo-600 flex items-center justify-center text-2xl font-bold text-white border-2 border-[#25273a]">
                  {initials}
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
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
                onClick={() => fileInputRef.current?.click()}
                title="Change profile photo"
                className="absolute -bottom-0.5 -right-0.5 w-7 h-7 rounded-full bg-blue-600 hover:bg-blue-500 text-white border-2 border-[#141520] flex items-center justify-center shadow-md transition-colors disabled:opacity-50"
              >
                <Camera className="w-3.5 h-3.5" />
              </button>
            </div>

            <div>
              <h1 className="text-xl font-bold text-white tracking-tight">
                {isLoading ? 'Loading...' : displayName}
              </h1>
              <div className="mt-1.5 inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#1a2236] border border-blue-500/30 text-[11px] font-medium text-blue-300">
                {roleLabel}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isEditing ? (
              <>
                <button
                  type="button"
                  onClick={handleCancelEdit}
                  disabled={saveMutation.isPending}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#101116] border border-[#25273a] hover:border-slate-600 text-xs font-semibold text-slate-300"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Cancel</span>
                </button>
                <button
                  type="button"
                  onClick={() => saveMutation.mutate()}
                  disabled={saveMutation.isPending}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shadow-sm disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{saveMutation.isPending ? 'Saving...' : 'Save changes'}</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setIsEditing(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shadow-sm transition-colors"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Edit profile</span>
              </button>
            )}
          </div>
        </div>

        {/* Two-Column Detail Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Column: Personal Information */}
          <div className="lg:col-span-7 bg-[#141520] border border-[#25273a] rounded-2xl p-6">
            <h2 className="text-base font-bold text-white mb-4">Personal information</h2>

            <div className="divide-y divide-[#25273a]/80">
              {/* FULL NAME */}
              <div className="py-3.5 flex items-start gap-3.5">
                <div className="w-9 h-9 rounded-lg bg-[#1a2236] border border-[#25273a] flex items-center justify-center text-blue-400 shrink-0 mt-0.5">
                  <User className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Full Name
                  </div>
                  {isEditing ? (
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="mt-1.5 w-full rounded-lg bg-[#101116] border border-[#25273a] px-3 py-1.5 text-xs text-white focus:outline-none focus:border-blue-500"
                    />
                  ) : (
                    <div className="mt-0.5 text-sm text-white font-medium">
                      {me?.name || <span className="text-slate-500 font-normal">Not added yet</span>}
                    </div>
                  )}
                </div>
              </div>

              {/* DATE OF BIRTH */}
              <div className="py-3.5 flex items-start gap-3.5">
                <div className="w-9 h-9 rounded-lg bg-[#1a2236] border border-[#25273a] flex items-center justify-center text-blue-400 shrink-0 mt-0.5">
                  <Cake className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Date of Birth
                  </div>
                  {isEditing ? (
                    <input
                      type="date"
                      value={dateOfBirth}
                      onChange={(e) => setDateOfBirth(e.target.value)}
                      className="mt-1.5 w-full rounded-lg bg-[#101116] border border-[#25273a] px-3 py-1.5 text-xs text-white focus:outline-none focus:border-blue-500"
                    />
                  ) : (
                    <div className="mt-0.5 text-sm text-white">
                      {me?.date_of_birth ? (
                        formatDob(me.date_of_birth)
                      ) : (
                        <span className="text-slate-500">Not added yet</span>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* PHONE NUMBER */}
              <div className="py-3.5 flex items-start gap-3.5">
                <div className="w-9 h-9 rounded-lg bg-[#1a2236] border border-[#25273a] flex items-center justify-center text-blue-400 shrink-0 mt-0.5">
                  <Phone className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Phone Number
                  </div>
                  {isEditing ? (
                    <input
                      type="text"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+91 98765 43210"
                      className="mt-1.5 w-full rounded-lg bg-[#101116] border border-[#25273a] px-3 py-1.5 text-xs text-white focus:outline-none focus:border-blue-500"
                    />
                  ) : (
                    <div className="mt-0.5 text-sm text-white">
                      {me?.phone || <span className="text-slate-500">Not added yet</span>}
                    </div>
                  )}
                </div>
              </div>

              {/* EMAIL (LOGIN) — Locked */}
              <div className="py-3.5 flex items-start gap-3.5">
                <div className="w-9 h-9 rounded-lg bg-[#1a2236] border border-[#25273a] flex items-center justify-center text-blue-400 shrink-0 mt-0.5">
                  <Mail className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    <span>Email (Login)</span>
                    <Lock className="w-3 h-3 text-slate-500" />
                  </div>
                  <div className="mt-0.5 text-sm text-white truncate">
                    {me?.email || <span className="text-slate-500">Not added yet</span>}
                  </div>
                </div>
              </div>

              {/* CITY */}
              <div className="py-3.5 flex items-start gap-3.5">
                <div className="w-9 h-9 rounded-lg bg-[#1a2236] border border-[#25273a] flex items-center justify-center text-blue-400 shrink-0 mt-0.5">
                  <MapPin className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    City
                  </div>
                  {isEditing ? (
                    <input
                      type="text"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="e.g., Chennai, Bengaluru"
                      className="mt-1.5 w-full rounded-lg bg-[#101116] border border-[#25273a] px-3 py-1.5 text-xs text-white focus:outline-none focus:border-blue-500"
                    />
                  ) : (
                    <div className="mt-0.5 text-sm text-white">
                      {me?.city || <span className="text-slate-500">Not added yet</span>}
                    </div>
                  )}
                </div>
              </div>

              {/* THEME */}
              <div className="py-3.5 flex items-start gap-3.5">
                <div className="w-9 h-9 rounded-lg bg-[#1a2236] border border-[#25273a] flex items-center justify-center text-blue-400 shrink-0 mt-0.5">
                  {themePref === 'dark' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Theme
                  </div>
                  {isEditing ? (
                    <div className="mt-1.5 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => applyTheme('dark')}
                        className={`px-3 py-1 rounded-md text-xs font-medium border ${
                          themePref === 'dark'
                            ? 'bg-blue-600/20 border-blue-500 text-blue-300'
                            : 'bg-[#101116] border-[#25273a] text-slate-400'
                        }`}
                      >
                        Dark
                      </button>
                      <button
                        type="button"
                        onClick={() => applyTheme('light')}
                        className={`px-3 py-1 rounded-md text-xs font-medium border ${
                          themePref === 'light'
                            ? 'bg-blue-600/20 border-blue-500 text-blue-300'
                            : 'bg-[#101116] border-[#25273a] text-slate-400'
                        }`}
                      >
                        Light
                      </button>
                    </div>
                  ) : (
                    <div className="mt-0.5 text-sm text-white">
                      {themePref === 'dark' ? 'Dark' : 'Light'}
                    </div>
                  )}
                </div>
              </div>

              {/* ABOUT ME */}
              <div className="pt-3.5 flex items-start gap-3.5">
                <div className="w-9 h-9 rounded-lg bg-[#1a2236] border border-[#25273a] flex items-center justify-center text-blue-400 shrink-0 mt-0.5">
                  <Pencil className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    About Me
                  </div>
                  {isEditing ? (
                    <textarea
                      rows={3}
                      value={bio}
                      onChange={(e) => setBio(e.target.value)}
                      placeholder="Tell your teammates a bit about your role and focus..."
                      className="mt-1.5 w-full rounded-lg bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
                    />
                  ) : (
                    <div className="mt-0.5 text-sm text-white whitespace-pre-wrap">
                      {me?.bio || <span className="text-slate-500">Not added yet</span>}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Work Details (Read-Only, Set by HR) */}
          <div className="lg:col-span-5 bg-[#141520] border border-[#25273a] rounded-2xl p-6">
            <div className="mb-4">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-white">Work details</h2>
                <Lock className="w-3.5 h-3.5 text-slate-500" />
              </div>
              <p className="text-xs text-slate-400 mt-0.5">Set by HR. You cannot change these.</p>
            </div>

            <div className="divide-y divide-[#25273a]/80">
              {/* JOINED */}
              <div className="py-3.5 flex items-start gap-3.5">
                <div className="w-9 h-9 rounded-lg bg-[#1a2236] border border-[#25273a] flex items-center justify-center text-blue-400 shrink-0 mt-0.5">
                  <Calendar className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    <span>Joined</span>
                    <Lock className="w-3 h-3 text-slate-500" />
                  </div>
                  <div className="mt-0.5 text-sm font-medium text-white">{joined.dateLabel}</div>
                  {joined.tenureLabel && (
                    <div className="text-xs text-slate-400 mt-0.5">{joined.tenureLabel}</div>
                  )}
                </div>
              </div>

              {/* EMPLOYEE CODE */}
              <div className="py-3.5 flex items-start gap-3.5">
                <div className="w-9 h-9 rounded-lg bg-[#1a2236] border border-[#25273a] flex items-center justify-center text-blue-400 shrink-0 mt-0.5">
                  <Hash className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    <span>Employee Code</span>
                    <Lock className="w-3 h-3 text-slate-500" />
                  </div>
                  <div className="mt-0.5 text-sm text-white">
                    {me?.employee_code || <span className="text-slate-500">Not added yet</span>}
                  </div>
                </div>
              </div>

              {/* ROLE */}
              <div className="py-3.5 flex items-start gap-3.5">
                <div className="w-9 h-9 rounded-lg bg-[#1a2236] border border-[#25273a] flex items-center justify-center text-blue-400 shrink-0 mt-0.5">
                  <Briefcase className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    <span>Role</span>
                    <Lock className="w-3 h-3 text-slate-500" />
                  </div>
                  <div className="mt-0.5 text-sm font-medium text-white">{roleLabel}</div>
                </div>
              </div>

              {/* DEPARTMENT */}
              <div className="py-3.5 flex items-start gap-3.5">
                <div className="w-9 h-9 rounded-lg bg-[#1a2236] border border-[#25273a] flex items-center justify-center text-blue-400 shrink-0 mt-0.5">
                  <Building2 className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    <span>Department</span>
                    <Lock className="w-3 h-3 text-slate-500" />
                  </div>
                  <div className="mt-0.5 text-sm text-white">
                    {me?.department || <span className="text-slate-500">Not added yet</span>}
                  </div>
                </div>
              </div>

              {/* DESIGNATION */}
              <div className="pt-3.5 flex items-start gap-3.5">
                <div className="w-9 h-9 rounded-lg bg-[#1a2236] border border-[#25273a] flex items-center justify-center text-blue-400 shrink-0 mt-0.5">
                  <Briefcase className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    <span>Designation</span>
                    <Lock className="w-3 h-3 text-slate-500" />
                  </div>
                  <div className="mt-0.5 text-sm text-white">
                    {me?.designation || <span className="text-slate-500">Not added yet</span>}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}
