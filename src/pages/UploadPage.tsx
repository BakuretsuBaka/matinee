import { useState } from 'react';
import { Link } from 'react-router-dom';
import { itemPageUrl } from '../api/archive';
import { cleanError, useAccount } from '../api/account';
import { formatBytes } from '../api/downloads';
import { parseTags, titleFromFile, uploadAvailable, useUploads } from '../api/upload';
import type { UploadJob } from '../global';
import Icon from '../components/Icon';
import { openExternal } from '../platform';

const LICENSES: [string, string][] = [
  ['none', 'No licence (all rights reserved)'],
  ['cc0', 'CC0: public domain dedication'],
  ['pdm', 'Public Domain Mark: already in the public domain'],
  ['cc-by', 'CC BY: share with credit'],
  ['cc-by-sa', 'CC BY-SA: share with credit, same licence'],
  ['cc-by-nc', 'CC BY-NC: share with credit, non-commercial'],
];

function JobRow({ job }: { job: UploadJob }) {
  const u = window.native!.upload;
  const pct = job.size ? Math.min(100, Math.round((job.sent / job.size) * 100)) : 0;
  const active = job.status === 'uploading' || job.status === 'queued';
  const url = itemPageUrl(job.identifier);
  return (
    <li className={`dl-row ${job.status}`}>
      <div className="dl-info">
        <div className="dl-title">
          {job.title}
          <span className="dl-sub"> · {job.fileName}</span>
        </div>
        <div className={`dl-status ${job.status === 'error' ? 'error' : ''}`}>
          {job.status === 'queued' && 'Waiting for the upload before it…'}
          {job.status === 'uploading' && `${pct}% · ${formatBytes(job.sent)} of ${formatBytes(job.size)}${job.error ? ` · ${job.error}` : ''}`}
          {job.status === 'done' && (
            <>
              Uploaded ({formatBytes(job.size)}). archive.org now makes its streaming copies, which can take from a few minutes to a few hours; then it
              shows up in Matinee.
            </>
          )}
          {job.status === 'error' && `Failed: ${job.error ?? 'unknown error'}`}
          {job.status === 'cancelled' && 'Cancelled'}
        </div>
        {active && <div className="dl-progress"><div style={{ width: `${pct}%` }} /></div>}
      </div>
      <div className="dl-actions">
        {job.status === 'done' && (
          <>
            <Link className="btn ghost small" to={`/title/${encodeURIComponent(job.identifier)}`}>Open</Link>
            <button className="btn ghost small" onClick={() => openExternal(url)}>archive.org <Icon name="external" size={14} /></button>
          </>
        )}
        {active ? (
          <button className="btn ghost small" onClick={() => u.cancel(job.id)}>Cancel</button>
        ) : (
          <button className="btn ghost small" onClick={() => u.forget(job.id)} title="Remove from this list (the video stays on archive.org)">Clear</button>
        )}
      </div>
    </li>
  );
}

export default function UploadPage() {
  const me = useAccount();
  const jobs = useUploads();
  const [file, setFile] = useState<{ token: string; name: string; size: number }>();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const [creator, setCreator] = useState('');
  const [date, setDate] = useState('');
  const [license, setLicense] = useState('none');
  const [rights, setRights] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  if (!uploadAvailable) return <main className="page"><div className="empty">Uploading is only available in the desktop app.</div></main>;
  if (!me.loggedIn)
    return (
      <main className="page upload">
        <div className="page-head"><h1>Upload a video</h1></div>
        <div className="empty">
          Uploads go to your archive.org account. <Link className="link" to="/settings">Log in in Settings</Link> first.
        </div>
      </main>
    );

  const choose = async () => {
    setError(undefined);
    try {
      const f = await window.native!.upload.pick();
      if (!f) return;
      setFile(f);
      setTitle((t) => t || titleFromFile(f.name));
    } catch (e) {
      setError(cleanError(e));
    }
  };

  const submit = async () => {
    if (!file) return;
    setBusy(true);
    setError(undefined);
    try {
      await window.native!.upload.start({
        token: file.token,
        rights,
        meta: { title, description, subjects: parseTags(tags), creator: creator || me.screenname, date, license },
      });
      setFile(undefined);
      setTitle('');
      setDescription('');
      setTags('');
      setDate('');
      setRights(false);
    } catch (e) {
      setError(cleanError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="page upload">
      <div className="page-head"><h1>Upload a video</h1></div>
      <section className="settings-card">
        <p>
          Your video is published on archive.org (in the Community Video collection) under your account, <strong>{me.screenname}</strong>, and
          can be seen by anyone. archive.org keeps what it hosts, so only upload what you made or are allowed to share.
        </p>
        <div className="upload-file">
          <button className="btn" onClick={choose}><Icon name="plus" /> {file ? 'Choose another file' : 'Choose a video'}</button>
          {file && <span className="upload-name">{file.name} <span className="dl-sub">({formatBytes(file.size)})</span></span>}
        </div>
        {file && (
          <form
            className="upload-form"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <label>Title<input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} required /></label>
            <label>Description<textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What is it? Who made it, when, anything worth knowing." /></label>
            <label>Tags<input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="comedy, 1950s, silent film (separate with commas)" /></label>
            <div className="upload-two">
              <label>Creator<input value={creator} onChange={(e) => setCreator(e.target.value)} placeholder={me.screenname} /></label>
              <label>Date<input value={date} onChange={(e) => setDate(e.target.value)} placeholder="2024 or 2024-05-17" pattern="\d{4}(-\d{2}(-\d{2})?)?" title="A year, or year-month, or a full date" /></label>
            </div>
            <label>Licence
              <select value={license} onChange={(e) => setLicense(e.target.value)}>
                {LICENSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label className="upload-rights">
              <input type="checkbox" className="toggle" checked={rights} onChange={(e) => setRights(e.target.checked)} />
              <span>I made this video or have the right to share it publicly on archive.org.</span>
            </label>
            <button className="btn primary" type="submit" disabled={busy || !title.trim() || !rights}>{busy ? 'Starting…' : 'Upload to archive.org'}</button>
          </form>
        )}
        {error && <div className="status error">{error}</div>}
      </section>

      {jobs.length > 0 && (
        <section>
          <h2 className="dl-heading">Your uploads</h2>
          <ul className="dl-list">{jobs.map((j) => <JobRow key={j.id} job={j} />)}</ul>
        </section>
      )}
    </main>
  );
}
