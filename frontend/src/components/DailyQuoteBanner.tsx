import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Quote } from 'lucide-react';
import { engagementAPI } from '../lib/api';

export default function DailyQuoteBanner() {
  const { data } = useQuery({
    queryKey: ['engagement', 'daily-quote'],
    queryFn: () => engagementAPI.getQuote(),
    staleTime: 60 * 60 * 1000,
    retry: false,
  });

  if (!data?.text) return null;

  return (
    <div className="mb-5 rounded-xl bg-gradient-to-r from-[#19182c] via-[#141520] to-[#141520] border border-[#25273a] px-4 py-3 flex items-start gap-3">
      <div className="w-8 h-8 rounded-lg bg-[#a98ae8]/15 border border-[#a98ae8]/30 flex items-center justify-center text-[#a98ae8] shrink-0 mt-0.5">
        <Quote className="w-4 h-4" />
      </div>
      <div className="min-w-0">
        <p className="text-xs sm:text-sm text-slate-200 italic leading-relaxed">
          &ldquo;{data.text}&rdquo;
        </p>
        <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-400">
          <span className="font-medium text-[#cbb5f5]">— {data.author || 'QUADE Connect'}</span>
          {data.category && (
            <span className="px-1.5 py-0.5 rounded bg-[#25273a] text-[10px] uppercase tracking-wider text-slate-300">
              {data.category}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
