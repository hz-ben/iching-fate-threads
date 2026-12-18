'use client';

import { Printer } from 'lucide-react';

export function ReportPrintButton({ label }: { label: string }) {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="inline-flex items-center gap-1.5 rounded-lg border border-[#156357] bg-[#fffefa] px-3.5 py-1.5 text-xs font-semibold text-[#103d36] hover:bg-[#e4ede5] transition cursor-pointer"
    >
      <Printer className="w-3.5 h-3.5" />
      <span>{label}</span>
    </button>
  );
}
