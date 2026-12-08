// The corner of a video thumbnail, like YouTube's: the length ("11:03"), or for an item with several videos
// the usual "stack" symbol and how many.
import { formatLength, useVideoLength } from '../api/durations';

function StackIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" aria-hidden>
      <rect x="8" y="8" width="13" height="13" rx="2" />
      <path d="M16 4.5V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h.5" />
    </svg>
  );
}

export default function LengthBadge({ id, runtime }: { id: string; runtime?: string }) {
  const { ref, info } = useVideoLength<HTMLSpanElement>(id, runtime);
  if (info && info.parts > 1)
    return (
      <span ref={ref} className="length-badge parts" title={`${info.parts} videos`} aria-label={`${info.parts} videos`}>
        <StackIcon /> {info.parts}
      </span>
    );
  return (
    <span ref={ref} className={`length-badge ${info?.sec ? '' : 'empty'}`} aria-label={info?.sec ? `Length ${formatLength(info.sec)}` : undefined}>
      {info?.sec ? formatLength(info.sec) : null}
    </span>
  );
}
