/**
 * Non-interactive diagonal watermark overlay repeating the signed-in student's email
 * across view-only course resources (PDF, DOC/DOCX/PPT/PPTX, spreadsheets, notebooks,
 * code/text, and images).
 */
export default function WatermarkOverlay({ email, name, dense = false }) {
  const label = String(email || name || 'Authorized LMS View').trim();
  const tiles = Array.from({ length: dense ? 24 : 16 }, (_, idx) => idx);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-10 overflow-hidden select-none"
      data-protected-watermark="true"
    >
      <div
        className={`grid h-full w-full ${
          dense ? 'grid-cols-3 gap-10 sm:grid-cols-4' : 'grid-cols-2 gap-12 sm:grid-cols-3 md:grid-cols-4'
        } items-center justify-items-center p-6`}
      >
        {tiles.map((idx) => (
          <div
            key={idx}
            className="flex flex-col items-center justify-center whitespace-nowrap text-center font-semibold tracking-wide text-ink-900/[0.08] -rotate-24"
            style={{ transform: 'rotate(-24deg)' }}
          >
            <span className="text-xs sm:text-sm">{label}</span>
            <span className="text-[9px] uppercase tracking-widest text-ink-900/[0.06]">
              View Only
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
