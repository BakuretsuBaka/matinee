// The video's length in the corner of a thumbnail ("11:03"), like YouTube's.
import { formatLength, useVideoLength } from '../api/durations';

export default function LengthBadge({ id, runtime }: { id: string; runtime?: string }) {
  const { ref, sec } = useVideoLength<HTMLSpanElement>(id, runtime);
  return (
    <span ref={ref} className={`length-badge ${sec ? '' : 'empty'}`} aria-label={sec ? `Length ${formatLength(sec)}` : undefined}>
      {sec ? formatLength(sec) : null}
    </span>
  );
}
