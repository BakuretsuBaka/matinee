import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getUploader, type Uploader } from '../api/uploader';

export function useUploader(id: string): Uploader | undefined {
  const [u, setU] = useState<Uploader>();
  useEffect(() => {
    let live = true;
    setU(undefined);
    getUploader(id).then((r) => live && setU(r));
    return () => {
      live = false;
    };
  }, [id]);
  return u;
}

export function Avatar({ src, size = 36 }: { src?: string; size?: number }) {
  const [bad, setBad] = useState(false);
  if (!src || bad) return null;
  return <img className="uploader-avatar" src={src} alt="" width={size} height={size} onError={() => setBad(true)} />;
}

/** The uploader of an item (screen name, and their picture when they have one), linking to their videos. */
export default function UploaderLink({ id, size = 36, className = '', fallback, label }: { id: string; size?: number; className?: string; fallback?: React.ReactNode; label?: string }) {
  const u = useUploader(id);
  if (!u) return <>{fallback}</>;
  return (
    <Link className={`uploader-link ${className}`} to={`/uploader/${encodeURIComponent(u.handle)}?v=${encodeURIComponent(id)}`}>
      {label && <em>{label}</em>}
      <Avatar src={u.avatar} size={size} />
      <span>{u.name}</span>
    </Link>
  );
}
