import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, BookOpen, Dna, FileText, GitFork, HeartPulse } from 'lucide-react';
import type { GenealogyHeritageResponse } from '../api/client';

interface Props {
  heritage?: GenealogyHeritageResponse;
  onInspectItem: (itemId: string) => void;
  onSwitchToTree: () => void;
}

export function FamilyHeritageTab({ heritage, onInspectItem, onSwitchToTree }: Props) {
  const navigate = useNavigate();
  const [activeAncestry, setActiveAncestry] = useState<string | null>(null);

  const chrSummary = useMemo(() => {
    if (!heritage?.chromosomes?.length) return { legend: [], copy1: [], copy2: [] };
    const colorByAnc = new Map<string, string>();
    const bpTotal = new Map<string, number>();
    const bpCopy1 = new Map<string, number>();
    const bpCopy2 = new Map<string, number>();

    for (const chr of heritage.chromosomes) {
      for (const cp of ['1', '2'] as const) {
        for (const seg of chr.copies[cp] || []) {
          const span = Math.max(0, seg.end - seg.start);
          colorByAnc.set(seg.ancestry, seg.color);
          bpTotal.set(seg.ancestry, (bpTotal.get(seg.ancestry) || 0) + span);
          if (cp === '1') bpCopy1.set(seg.ancestry, (bpCopy1.get(seg.ancestry) || 0) + span);
          else bpCopy2.set(seg.ancestry, (bpCopy2.get(seg.ancestry) || 0) + span);
        }
      }
    }

    const legend = Array.from(bpTotal.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([ancestry, bp]) => ({
        ancestry,
        color: colorByAnc.get(ancestry) || '#8694b6',
        bp,
      }));

    const topForCopy = (map: Map<string, number>) => {
      const total = Array.from(map.values()).reduce((a, b) => a + b, 0) || 1;
      return Array.from(map.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([ancestry, bp]) => ({
          ancestry,
          color: colorByAnc.get(ancestry) || '#8694b6',
          pct: Math.round((bp / total) * 1000) / 10,
        }));
    };

    return {
      legend,
      copy1: topForCopy(bpCopy1),
      copy2: topForCopy(bpCopy2),
    };
  }, [heritage]);

  if (!heritage || !heritage.available) {
    return (
      <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-12 text-center">
        <Dna className="mx-auto h-8 w-8 text-stone-400" />
        <p className="mt-2 text-sm font-semibold text-stone-800">No DNA Ancestry reports imported yet</p>
        <p className="mt-1 text-xs text-stone-500">
          Import your 23andMe Ancestry Composition CSV and PDFs to view your heritage breakdown here.
        </p>
      </div>
    );
  }

  const treeGens = heritage.tree_generations || [];
  const healthGeneticsCount = heritage.health_genetics_count || 0;

  return (
    <div className="space-y-5">
      {/* Reciprocal Bridge to Personal Health 23andMe Genetics */}
      {healthGeneticsCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200/80 bg-rose-50/40 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="rounded-xl bg-rose-100 p-2 text-rose-700">
              <HeartPulse className="h-4 w-4" />
            </span>
            <div>
              <div className="text-xs font-semibold text-stone-900">
                23andMe Health Genetics ({healthGeneticsCount} Reports)
              </div>
              <div className="text-[11px] text-stone-600">
                Explore your genetic health predispositions, carrier status, and wellness traits in Personal Health.
              </div>
            </div>
          </div>
          <Link
            to="/health?tab=genetics"
            className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 shadow-2xs ring-1 ring-rose-200 hover:bg-rose-50"
          >
            Open Health Genetics <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Ancestry Composition */}
        <div className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-xs lg:col-span-7">
          <div>
            <h2 className="text-sm font-bold text-stone-900">Ancestry Composition (23andMe)</h2>
            <p className="text-xs text-stone-500">Regional breakdown from your imported 23andMe ancestry reports.</p>
          </div>

          {/* Stacked bar of top-level populations */}
          <div className="flex h-4 w-full overflow-hidden rounded-full bg-stone-100">
            {heritage.percentages
              .filter((p) =>
                ['Southern European', 'Ashkenazi Jewish', 'Northwestern European', 'Indigenous American', 'Trace Ancestry'].includes(
                  p.label,
                ),
              )
              .map((p) => (
                <div
                  key={p.label}
                  style={{ width: `${p.percent}%`, backgroundColor: p.color }}
                  title={`${p.label}: ${p.percent}%`}
                />
              ))}
          </div>

          <div className="space-y-2">
            {heritage.percentages.map((p) => {
              const isSub = ['Italian', 'Spanish & Portuguese', 'Greek & Balkan', 'Broadly Southern European', 'French & German'].includes(
                p.label,
              );
              const isHighlighted = activeAncestry === p.label;
              return (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setActiveAncestry((cur) => (cur === p.label ? null : p.label))}
                  className={`flex w-full items-center justify-between rounded-lg px-2 py-1 text-left text-xs transition ${
                    isSub ? 'pl-6 text-stone-600' : 'font-semibold text-stone-900'
                  } ${isHighlighted ? 'bg-teal-50 ring-1 ring-teal-300' : 'hover:bg-stone-50'}`}
                >
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: p.color }} />
                    <span>{p.label}</span>
                    {p.region_note && (
                      <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-normal text-stone-600">
                        {p.region_note}
                      </span>
                    )}
                  </div>
                  <span className="font-mono">{p.percent.toFixed(1)}%</span>
                </button>
              );
            })}
          </div>

          {/* Original Reports */}
          {heritage.source_items.length > 0 && (
            <div className="border-t border-stone-100 pt-3">
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                Original Imported Reports
              </div>
              <div className="flex flex-wrap gap-2">
                {heritage.source_items.map((it) => (
                  <div
                    key={it.id}
                    className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-stone-50 px-2.5 py-1 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => onInspectItem(it.id)}
                      className="inline-flex items-center gap-1.5 font-medium text-stone-700 hover:text-teal-800"
                    >
                      <FileText className="h-3.5 w-3.5 text-teal-700" />
                      {it.title}
                    </button>
                    <span className="text-stone-300">·</span>
                    <button
                      type="button"
                      onClick={() => navigate(`/reader?item=${encodeURIComponent(it.id)}`)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-stone-500 hover:text-stone-900"
                      title="Open in Reader"
                    >
                      <BookOpen className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Ancestry Timeline + Documented Tree Generations */}
        <div className="space-y-5 rounded-2xl border border-stone-200 bg-white p-5 shadow-xs lg:col-span-5">
          <div className="space-y-3">
            <div>
              <h2 className="text-sm font-bold text-stone-900">Ancestry Timeline</h2>
              <p className="text-xs text-stone-500">
                Estimated generations since your most recent ancestor in each population
                {heritage.anchor_birth_year ? ` (anchored to ${heritage.anchor_birth_year})` : ''}.
              </p>
            </div>
            <div className="space-y-3">
              {heritage.timeline.map((t) => {
                const leftPct = Math.max(0, ((t.gen_min - 1) / 8) * 100);
                const widthPct = Math.max(12, ((t.gen_max - t.gen_min + 1) / 8) * 100);
                return (
                  <div key={t.population} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-stone-800">{t.population}</span>
                      <span className="font-mono text-[11px] text-stone-500">
                        Gen {t.generations} · ~{t.approx_years}
                      </span>
                    </div>
                    <div className="relative h-2.5 w-full rounded-full bg-stone-100">
                      <div
                        className="absolute top-0 h-2.5 rounded-full bg-teal-600/80"
                        style={{ left: `${leftPct}%`, width: `${Math.min(100 - leftPct, widthPct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {treeGens.length > 0 && (
            <div className="border-t border-stone-100 pt-4">
              <div className="mb-2 flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-bold text-stone-900">
                  <GitFork className="h-3.5 w-3.5 text-teal-700" />
                  Documented Tree Depth
                </div>
                <button
                  type="button"
                  onClick={onSwitchToTree}
                  className="text-[11px] font-medium text-teal-700 hover:underline"
                >
                  Open Tree →
                </button>
              </div>
              <div className="space-y-1.5">
                {treeGens.map((g) => (
                  <div key={g.generation} className="flex items-center justify-between text-[11px]">
                    <span className="text-stone-700">
                      <strong className="font-mono text-teal-800">Gen {g.generation}</strong> · {g.label}
                    </span>
                    <span className="font-mono text-stone-500">
                      {g.count} {g.count === 1 ? 'ancestor' : 'ancestors'}
                      {g.min_year ? ` (${g.min_year}${g.max_year && g.max_year !== g.min_year ? `–${g.max_year}` : ''})` : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Interactive Chromosome Painting */}
        {heritage.chromosomes.length > 0 && (
          <div className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-xs lg:col-span-12">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-stone-900">Chromosome Painting</h2>
                <p className="text-xs text-stone-500">
                  Rendered from your 23andMe Ancestry Composition CSV · click a population below to highlight its segments.
                </p>
              </div>
              {activeAncestry && (
                <button
                  type="button"
                  onClick={() => setActiveAncestry(null)}
                  className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-100"
                >
                  Clear highlight: {activeAncestry}
                </button>
              )}
            </div>

            {/* Interactive Population Legend */}
            {chrSummary.legend.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {chrSummary.legend.map((item) => {
                  const active = activeAncestry === item.ancestry;
                  return (
                    <button
                      key={item.ancestry}
                      type="button"
                      onClick={() => setActiveAncestry((cur) => (cur === item.ancestry ? null : item.ancestry))}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                        active
                          ? 'border-teal-700 bg-teal-50 text-teal-950 ring-1 ring-teal-300'
                          : 'border-stone-200 bg-stone-50 text-stone-700 hover:bg-white'
                      }`}
                    >
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color }} />
                      {item.ancestry}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Copy 1 vs Copy 2 Inheritance Summary */}
            {(chrSummary.copy1.length > 0 || chrSummary.copy2.length > 0) && (
              <div className="grid gap-3 sm:grid-cols-2">
                {[
                  { title: 'Chromosome Copy 1 (Parent Side A)', list: chrSummary.copy1 },
                  { title: 'Chromosome Copy 2 (Parent Side B)', list: chrSummary.copy2 },
                ].map((side) => (
                  <div key={side.title} className="rounded-xl border border-stone-100 bg-stone-50/70 px-3 py-2.5">
                    <div className="mb-1.5 text-[11px] font-semibold text-stone-700">{side.title}</div>
                    <div className="flex flex-wrap gap-2">
                      {side.list.map((s) => (
                        <span key={s.ancestry} className="inline-flex items-center gap-1 text-[11px] text-stone-600">
                          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: s.color }} />
                          <span>{s.ancestry}</span>
                          <span className="font-mono text-stone-500">{s.pct}%</span>
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {heritage.chromosomes.map((chr) => (
                <div key={chr.chromosome} className="flex items-center gap-2 rounded-lg border border-stone-100 bg-stone-50/70 px-2.5 py-1.5">
                  <span className="w-6 shrink-0 text-[11px] font-semibold text-stone-600">
                    {chr.chromosome}
                  </span>
                  <div className="flex-1 space-y-1">
                    {(['1', '2'] as const).map((cp) => {
                      const segs = chr.copies[cp] || [];
                      if (segs.length === 0) return null;
                      return (
                        <div key={cp} className="relative h-2 w-full overflow-hidden rounded-full bg-stone-200">
                          {segs.map((s, idx) => {
                            const left = (s.start / Math.max(1, chr.max_bp)) * 100;
                            const width = Math.max(1.5, ((s.end - s.start) / Math.max(1, chr.max_bp)) * 100);
                            const dimmed = activeAncestry !== null && s.ancestry !== activeAncestry;
                            return (
                              <div
                                key={idx}
                                title={`Chr ${chr.chromosome} (Copy ${cp}): ${s.ancestry}`}
                                style={{
                                  left: `${left}%`,
                                  width: `${width}%`,
                                  backgroundColor: s.color,
                                  opacity: dimmed ? 0.16 : 1,
                                }}
                                className="absolute top-0 h-2 transition-opacity"
                              />
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
