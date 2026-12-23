import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Sparkles, UserRound, X } from 'lucide-react';
import { api } from '../api/client';

export function ProfileOnboardingBanner() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [expanded, setExpanded] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [emailsOrAliases, setEmailsOrAliases] = useState('');

  const saveMutation = useMutation({
    mutationFn: () => {
      const parsedIdentities = emailsOrAliases
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((val) => ({
          identifier_type: val.includes('@') ? 'email' : /^\d{5,12}$/.test(val) ? 'icq_uin' : 'alias',
          value: val,
        }));
      return api.updateProfile({
        display_name: displayName.trim(),
        birth_date: birthDate.trim() || null,
        identities: parsedIdentities,
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['profile'] });
    },
  });

  const dismissMutation = useMutation({
    mutationFn: api.dismissProfileOnboarding,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['profile'] });
    },
  });

  return (
    <div className="mb-5 rounded-2xl border border-teal-200 bg-gradient-to-r from-teal-50/90 to-white p-4 shadow-2xs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-700 text-white">
            <UserRound className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
              <span>Who is this archive about?</span>
              <Sparkles className="h-3.5 w-3.5 text-teal-600" />
            </div>
            <p className="mt-0.5 text-xs text-stone-600">
              Set up your Archive Subject Profile (name, birthday, and emails/aliases) to unlock age-at-event badges, self-recognition in messages, and personalized AI context.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!expanded && (
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="rounded-xl bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800"
            >
              Quick Setup
            </button>
          )}
          <button
            type="button"
            onClick={() => navigate('/settings?tab=profile')}
            className="rounded-xl border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
          >
            Full Profile
          </button>
          <button
            type="button"
            onClick={() => dismissMutation.mutate()}
            disabled={dismissMutation.isPending}
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
            title="Skip for now (you can set this up anytime in Settings → Profile)"
            aria-label="Dismiss profile setup"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {expanded && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (displayName.trim()) saveMutation.mutate();
          }}
          className="mt-4 grid gap-3 border-t border-teal-100 pt-3.5 sm:grid-cols-3"
        >
          <div>
            <label className="block text-[11px] font-medium text-stone-700">
              Display Name <span className="text-rose-600">*</span>
            </label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Mark Krynsky"
              required
              autoFocus
              className="mt-1 w-full rounded-xl border border-stone-300 bg-white px-3 py-1.5 text-xs focus:border-teal-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-stone-700">Date of Birth</label>
            <input
              type="date"
              value={birthDate}
              onChange={(e) => setBirthDate(e.target.value)}
              className="mt-1 w-full rounded-xl border border-stone-300 bg-white px-3 py-1.5 text-xs focus:border-teal-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-stone-700">
              Emails, Aliases, or ICQ # (comma-separated)
            </label>
            <input
              type="text"
              value={emailsOrAliases}
              onChange={(e) => setEmailsOrAliases(e.target.value)}
              placeholder="alex@gmail.com, Al, 2063396"
              className="mt-1 w-full rounded-xl border border-stone-300 bg-white px-3 py-1.5 text-xs focus:border-teal-600 focus:outline-none"
            />
          </div>
          <div className="flex items-center justify-end gap-2 sm:col-span-3">
            {saveMutation.isError && (
              <span className="mr-auto text-xs text-rose-700">{(saveMutation.error as Error).message}</span>
            )}
            <button
              type="button"
              onClick={() => dismissMutation.mutate()}
              className="rounded-xl px-3 py-1.5 text-xs text-stone-500 hover:text-stone-800"
            >
              Skip for now
            </button>
            <button
              type="submit"
              disabled={!displayName.trim() || saveMutation.isPending}
              className="rounded-xl bg-teal-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-40"
            >
              {saveMutation.isPending ? 'Saving...' : 'Save Profile'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
