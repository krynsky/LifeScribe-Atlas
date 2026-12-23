import { SettingsVocabularyPanel } from '../components/SettingsVocabularyPanel';

export function TagsPage() {
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-stone-900">Tags &amp; Vocabulary</h1>
        <p className="mt-0.5 text-xs text-stone-500">
          Curate your controlled tag hierarchy, merge synonyms permanently, review incoming terms, and hide noisy tags.
        </p>
      </div>
      <SettingsVocabularyPanel />
    </div>
  );
}
