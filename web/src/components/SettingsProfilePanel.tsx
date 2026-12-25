import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AtSign,
  BookMarked,
  CheckCircle2,
  Home,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import {
  api,
  type ProfileHomeLocation,
  type ProfileIdentity,
  type ProfileLifeChapter,
} from '../api/client';
import { IS_DEMO_MODE } from '../lib/mediaUrls';

const IDENTITY_TYPE_OPTIONS: { value: string; label: string; placeholder: string }[] = [
  { value: 'email', label: 'Email Address', placeholder: 'e.g. name@example.com' },
  { value: 'alias', label: 'Alias / Former Name', placeholder: 'e.g. maiden name, nickname' },
  { value: 'phone', label: 'Phone Number', placeholder: 'e.g. +1 555-123-4567' },
  { value: 'icq_uin', label: 'ICQ Number', placeholder: 'e.g. 2063396' },
  { value: 'handle', label: 'Handle / Username', placeholder: 'e.g. @jdoe99' },
  { value: 'other', label: 'Other Identifier', placeholder: 'e.g. legacy screen name' },
];

const IDENTITY_BADGE_LABELS: Record<string, string> = {
  name: 'Name',
  alias: 'Alias',
  email: 'Email',
  phone: 'Phone',
  icq_uin: 'ICQ',
  handle: 'Handle',
  xmp_face: 'Photo Face',
  other: 'Other',
};

export function SettingsProfilePanel() {
  const qc = useQueryClient();
  const { data: profile, isLoading } = useQuery({
    queryKey: ['profile'],
    queryFn: api.getProfile,
  });

  const [displayName, setDisplayName] = useState('');
  const [legalName, setLegalName] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [birthPlace, setBirthPlace] = useState('');
  const [bio, setBio] = useState('');
  const [shareCloud, setShareCloud] = useState(false);
  const [identities, setIdentities] = useState<ProfileIdentity[]>([]);
  const [homeLocations, setHomeLocations] = useState<ProfileHomeLocation[]>([]);
  const [lifeChapters, setLifeChapters] = useState<ProfileLifeChapter[]>([]);

  // Quick-add states
  const [newIdType, setNewIdType] = useState('email');
  const [newIdValue, setNewIdValue] = useState('');
  const [newHomeCity, setNewHomeCity] = useState('');
  const [newHomeRegion, setNewHomeRegion] = useState('');
  const [newHomeCountry, setNewHomeCountry] = useState('');
  const [newHomeStart, setNewHomeStart] = useState('');
  const [newHomeEnd, setNewHomeEnd] = useState('');
  const [newHomeCurrent, setNewHomeCurrent] = useState(false);

  const [newChapTitle, setNewChapTitle] = useState('');
  const [newChapStart, setNewChapStart] = useState('');
  const [newChapEnd, setNewChapEnd] = useState('');
  const [newChapNotes, setNewChapNotes] = useState('');

  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (!profile) return;
    setDisplayName(profile.display_name || '');
    setLegalName(profile.legal_name || '');
    setBirthDate(profile.birth_date || '');
    setBirthPlace(profile.birth_place || '');
    setBio(profile.bio || '');
    setShareCloud(Boolean(profile.share_profile_with_cloud_ai));
    setIdentities(profile.identities || []);
    setHomeLocations(profile.home_locations || []);
    setLifeChapters(profile.life_chapters || []);
  }, [profile]);

  const saveMutation = useMutation({
    mutationFn: () =>
      api.updateProfile({
        display_name: displayName.trim(),
        legal_name: legalName.trim(),
        birth_date: birthDate.trim() || null,
        birth_place: birthPlace.trim(),
        bio: bio.trim(),
        home_locations: homeLocations,
        life_chapters: lifeChapters,
        share_profile_with_cloud_ai: shareCloud,
        identities: identities.map((i) => ({
          identifier_type: i.identifier_type,
          value: i.value,
          source_platform: i.source_platform || '',
        })),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['profile'] });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 3000);
    },
  });

  const handleAddIdentity = () => {
    const val = newIdValue.trim();
    if (!val) return;
    if (
      !identities.some(
        (i) => i.identifier_type === newIdType && i.value.toLowerCase() === val.toLowerCase(),
      )
    ) {
      setIdentities([...identities, { identifier_type: newIdType, value: val, source_platform: '' }]);
    }
    setNewIdValue('');
  };

  const handleAddHome = () => {
    if (!newHomeCity.trim() && !newHomeRegion.trim() && !newHomeCountry.trim()) return;
    setHomeLocations([
      ...homeLocations,
      {
        city: newHomeCity.trim(),
        region: newHomeRegion.trim(),
        country: newHomeCountry.trim(),
        start_year: newHomeStart.trim() ? Number(newHomeStart) : null,
        end_year: newHomeEnd.trim() ? Number(newHomeEnd) : null,
        is_current: newHomeCurrent,
      },
    ]);
    setNewHomeCity('');
    setNewHomeRegion('');
    setNewHomeCountry('');
    setNewHomeStart('');
    setNewHomeEnd('');
    setNewHomeCurrent(false);
  };

  const handleAddChapter = () => {
    if (!newChapTitle.trim()) return;
    setLifeChapters([
      ...lifeChapters,
      {
        id: `ch_${Date.now()}`,
        title: newChapTitle.trim(),
        start_year: newChapStart.trim() ? Number(newChapStart) : null,
        end_year: newChapEnd.trim() ? Number(newChapEnd) : null,
        notes: newChapNotes.trim(),
      },
    ]);
    setNewChapTitle('');
    setNewChapStart('');
    setNewChapEnd('');
    setNewChapNotes('');
  };

  if (isLoading) {
    return (
      <div className="rounded-2xl border border-stone-200 bg-white p-6 text-sm text-stone-500">
        Loading archive profile...
      </div>
    );
  }

  const activeIdOption = IDENTITY_TYPE_OPTIONS.find((o) => o.value === newIdType) || IDENTITY_TYPE_OPTIONS[0];

  return (
    <div className="space-y-6">
      {/* Core Identity */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
              <UserRound className="h-4 w-4 text-teal-700" />
              Archive Subject Profile
            </div>
            <p className="mt-0.5 text-xs text-stone-500">
              Identify the primary person this archive belongs to. Unlocks age-at-event badges, self-recognition in messages and photos, and grounded AI context.
            </p>
          </div>
          {!IS_DEMO_MODE && (
            <button
              type="button"
              onClick={() => saveMutation.mutate()}
              disabled={!displayName.trim() || saveMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-40"
            >
              <Save className="h-3.5 w-3.5" />
              {saveMutation.isPending ? 'Saving...' : 'Save Profile'}
            </button>
          )}
        </div>

        {savedNotice && (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            Profile saved locally to your archive database.
          </div>
        )}
        {saveMutation.isError && (
          <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            {(saveMutation.error as Error).message}
          </div>
        )}

        <fieldset disabled={IS_DEMO_MODE} className="mt-4 grid gap-4 sm:grid-cols-2 disabled:opacity-80">
          <div>
            <label className="block text-xs font-medium text-stone-700">
              Display Name <span className="text-rose-600">*</span>
            </label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Mark Krynsky"
              className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50/50 px-3 py-2 text-xs focus:border-teal-600 focus:bg-white focus:outline-none disabled:cursor-not-allowed disabled:bg-stone-100"
            />
            <p className="mt-1 text-[11px] text-stone-400">
              Shown everywhere in the app (sidebar, People directory, timelines).
            </p>
          </div>
          <div>
            <label className="block text-xs font-medium text-stone-700">Full Legal Name (optional)</label>
            <input
              type="text"
              value={legalName}
              onChange={(e) => setLegalName(e.target.value)}
              placeholder="e.g. Mark Albert Krynsky"
              className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50/50 px-3 py-2 text-xs focus:border-teal-600 focus:bg-white focus:outline-none disabled:cursor-not-allowed disabled:bg-stone-100"
            />
            <p className="mt-1 text-[11px] text-stone-400">
              Automatically remembered as a matching identity for official documents and records.
            </p>
          </div>
          <div>
            <label className="block text-xs font-medium text-stone-700">Date of Birth</label>
            <input
              type="date"
              value={birthDate}
              onChange={(e) => setBirthDate(e.target.value)}
              className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50/50 px-3 py-2 text-xs focus:border-teal-600 focus:bg-white focus:outline-none disabled:cursor-not-allowed disabled:bg-stone-100"
            />
            <p className="mt-1 text-[11px] text-stone-400">
              Used to display your age on dated photos, documents, and timeline events.
            </p>
          </div>
          <div>
            <label className="block text-xs font-medium text-stone-700">Birthplace</label>
            <input
              type="text"
              value={birthPlace}
              onChange={(e) => setBirthPlace(e.target.value)}
              placeholder="e.g. Chicago, Illinois, USA"
              className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50/50 px-3 py-2 text-xs focus:border-teal-600 focus:bg-white focus:outline-none disabled:cursor-not-allowed disabled:bg-stone-100"
            />
          </div>
        </fieldset>
      </section>

      {/* Known Aliases, Emails, Phones & Handles */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
          <AtSign className="h-4 w-4 text-teal-700" />
          Known Aliases, Emails, Phones & Legacy Handles
        </div>
        <p className="mt-0.5 text-xs text-stone-500">
          Add any past or current names, email addresses, phone numbers, ICQ numbers, or screen names that identify you across your archive.
        </p>

        {!IS_DEMO_MODE && (
          <div className="mt-3 flex flex-wrap gap-2">
            <select
              value={newIdType}
              onChange={(e) => setNewIdType(e.target.value)}
              className="rounded-xl border border-stone-300 bg-white px-3 py-1.5 text-xs"
            >
              {IDENTITY_TYPE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={newIdValue}
              onChange={(e) => setNewIdValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddIdentity();
                }
              }}
              placeholder={activeIdOption.placeholder}
              className="min-w-[220px] flex-1 rounded-xl border border-stone-300 bg-stone-50/50 px-3 py-1.5 text-xs focus:border-teal-600 focus:bg-white focus:outline-none"
            />
            <button
              type="button"
              onClick={handleAddIdentity}
              disabled={!newIdValue.trim()}
              className="inline-flex items-center gap-1 rounded-xl border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-100 disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
              Add
            </button>
          </div>
        )}

        <div className="mt-3 flex flex-wrap gap-1.5">
          {identities.length === 0 ? (
            <span className="text-xs text-stone-400">No aliases or handles added yet.</span>
          ) : (
            identities.map((ident, idx) => (
              <span
                key={`${ident.identifier_type}-${ident.value}-${idx}`}
                className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-stone-50 px-2.5 py-1 text-xs text-stone-800"
              >
                <span className="rounded bg-teal-100/80 px-1.5 py-0.5 text-[10px] font-medium text-teal-900">
                  {IDENTITY_BADGE_LABELS[ident.identifier_type] || ident.identifier_type}
                </span>
                <span>{ident.value}</span>
                {!IS_DEMO_MODE && (
                  <button
                    type="button"
                    onClick={() => setIdentities(identities.filter((_, i) => i !== idx))}
                    className="text-stone-400 hover:text-rose-600"
                    aria-label={`Remove ${ident.value}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </span>
            ))
          )}
        </div>
      </section>

      {/* Home Locations */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
          <Home className="h-4 w-4 text-teal-700" />
          Home Base & Cities Lived In
        </div>
        <p className="mt-0.5 text-xs text-stone-500">
          Helps distinguish everyday home life from travel and trips across your map and timeline.
        </p>

        {!IS_DEMO_MODE && (
          <>
            <div className="mt-3 grid gap-2 sm:grid-cols-6">
              <input
                type="text"
                value={newHomeCity}
                onChange={(e) => setNewHomeCity(e.target.value)}
                placeholder="City"
                className="rounded-xl border border-stone-300 bg-stone-50/50 px-2.5 py-1.5 text-xs sm:col-span-2"
              />
              <input
                type="text"
                value={newHomeRegion}
                onChange={(e) => setNewHomeRegion(e.target.value)}
                placeholder="State / Region"
                className="rounded-xl border border-stone-300 bg-stone-50/50 px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                value={newHomeCountry}
                onChange={(e) => setNewHomeCountry(e.target.value)}
                placeholder="Country"
                className="rounded-xl border border-stone-300 bg-stone-50/50 px-2.5 py-1.5 text-xs"
              />
              <input
                type="number"
                value={newHomeStart}
                onChange={(e) => setNewHomeStart(e.target.value)}
                placeholder="From yr"
                className="rounded-xl border border-stone-300 bg-stone-50/50 px-2.5 py-1.5 text-xs"
              />
              <input
                type="number"
                value={newHomeEnd}
                onChange={(e) => setNewHomeEnd(e.target.value)}
                placeholder="To yr"
                className="rounded-xl border border-stone-300 bg-stone-50/50 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div className="mt-2 flex items-center justify-between">
              <label className="inline-flex items-center gap-2 text-xs text-stone-600">
                <input
                  type="checkbox"
                  checked={newHomeCurrent}
                  onChange={(e) => setNewHomeCurrent(e.target.checked)}
                  className="rounded border-stone-300 text-teal-700"
                />
                Current home
              </label>
              <button
                type="button"
                onClick={handleAddHome}
                disabled={!newHomeCity.trim() && !newHomeRegion.trim() && !newHomeCountry.trim()}
                className="inline-flex items-center gap-1 rounded-xl border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-100 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Location
              </button>
            </div>
          </>
        )}

        {homeLocations.length > 0 && (
          <div className="mt-3 divide-y divide-stone-100 rounded-xl border border-stone-200">
            {homeLocations.map((h, idx) => (
              <div key={idx} className="flex items-center justify-between px-3 py-2 text-xs">
                <div>
                  <span className="font-medium text-stone-900">
                    {[h.city, h.region, h.country].filter(Boolean).join(', ')}
                  </span>
                  {(h.start_year || h.end_year) && (
                    <span className="ml-2 text-stone-500">
                      ({h.start_year || '?'}–{h.end_year || (h.is_current ? 'Present' : '?')})
                    </span>
                  )}
                  {h.is_current && (
                    <span className="ml-2 rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-medium text-teal-800">
                      Current
                    </span>
                  )}
                </div>
                {!IS_DEMO_MODE && (
                  <button
                    type="button"
                    onClick={() => setHomeLocations(homeLocations.filter((_, i) => i !== idx))}
                    className="text-stone-400 hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Life Chapters / Eras */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
          <BookMarked className="h-4 w-4 text-teal-700" />
          Life Chapters & Eras (Optional)
        </div>
        <p className="mt-0.5 text-xs text-stone-500">
          Define rough chapters of your life (e.g., &ldquo;College 1998–2002&rdquo;, &ldquo;Seattle Years&rdquo;) to give context to timelines and AI questions.
        </p>

        {!IS_DEMO_MODE && (
          <>
            <div className="mt-3 grid gap-2 sm:grid-cols-6">
              <input
                type="text"
                value={newChapTitle}
                onChange={(e) => setNewChapTitle(e.target.value)}
                placeholder="Chapter title (e.g. College Years)"
                className="rounded-xl border border-stone-300 bg-stone-50/50 px-2.5 py-1.5 text-xs sm:col-span-2"
              />
              <input
                type="number"
                value={newChapStart}
                onChange={(e) => setNewChapStart(e.target.value)}
                placeholder="Start yr"
                className="rounded-xl border border-stone-300 bg-stone-50/50 px-2.5 py-1.5 text-xs"
              />
              <input
                type="number"
                value={newChapEnd}
                onChange={(e) => setNewChapEnd(e.target.value)}
                placeholder="End yr"
                className="rounded-xl border border-stone-300 bg-stone-50/50 px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                value={newChapNotes}
                onChange={(e) => setNewChapNotes(e.target.value)}
                placeholder="Short note (optional)"
                className="rounded-xl border border-stone-300 bg-stone-50/50 px-2.5 py-1.5 text-xs sm:col-span-2"
              />
            </div>
            <div className="mt-2 flex justify-end">
              <button
                type="button"
                onClick={handleAddChapter}
                disabled={!newChapTitle.trim()}
                className="inline-flex items-center gap-1 rounded-xl border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-100 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Chapter
              </button>
            </div>
          </>
        )}

        {lifeChapters.length > 0 && (
          <div className="mt-3 divide-y divide-stone-100 rounded-xl border border-stone-200">
            {lifeChapters.map((c, idx) => (
              <div key={c.id || idx} className="flex items-center justify-between px-3 py-2 text-xs">
                <div>
                  <span className="font-medium text-stone-900">{c.title}</span>
                  {(c.start_year || c.end_year) && (
                    <span className="ml-2 text-stone-500">
                      ({c.start_year || '?'}–{c.end_year || 'Present'})
                    </span>
                  )}
                  {c.notes && <span className="ml-2 text-stone-500">— {c.notes}</span>}
                </div>
                {!IS_DEMO_MODE && (
                  <button
                    type="button"
                    onClick={() => setLifeChapters(lifeChapters.filter((_, i) => i !== idx))}
                    className="text-stone-400 hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Bio & AI Privacy */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
          <ShieldCheck className="h-4 w-4 text-teal-700" />
          Bio Notes & AI Privacy
        </div>
        <textarea
          value={bio}
          onChange={(e) => setBio(e.target.value)}
          disabled={IS_DEMO_MODE}
          rows={3}
          placeholder="Optional 2–3 sentences about yourself to help local AI chat understand your background..."
          className="mt-3 w-full rounded-xl border border-stone-300 bg-stone-50/50 p-3 text-xs focus:border-teal-600 focus:bg-white focus:outline-none disabled:cursor-not-allowed disabled:bg-stone-100"
        />

        <label className="mt-3 flex items-start gap-2.5 rounded-xl border border-stone-200 bg-stone-50 p-3 text-xs">
          <input
            type="checkbox"
            checked={shareCloud}
            disabled={IS_DEMO_MODE}
            onChange={(e) => setShareCloud(e.target.checked)}
            className="mt-0.5 rounded border-stone-300 text-teal-700"
          />
          <div>
            <div className="font-medium text-stone-900">Share profile summary with cloud AI providers</div>
            <div className="mt-0.5 text-[11px] text-stone-500">
              Your profile is always stored locally and available to local/LAN AI models (Ollama, LM Studio) and local MCP. Turn this on only if you also want cloud AI models to see your name, birth date, and aliases when answering questions.
            </div>
          </div>
        </label>

        {!IS_DEMO_MODE && (
          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={() => saveMutation.mutate()}
              disabled={!displayName.trim() || saveMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-40"
            >
              <Save className="h-3.5 w-3.5" />
              {saveMutation.isPending ? 'Saving...' : 'Save Profile'}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
