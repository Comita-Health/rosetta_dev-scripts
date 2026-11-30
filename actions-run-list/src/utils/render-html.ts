import type { IRunJobView, IRunView, IStackProgressEvent } from '../types.js';
import { escapeHtml } from './escape-html.js';
import { formatDuration, formatEta } from './format-duration.js';
import { formatLocalStart } from './format-local-start.js';

const shaShort = (sha: string): string =>
  sha.length <= 7 ? sha : sha.slice(0, 7);

const githubCommitUrl = (repo: string, sha: string): string =>
  `https://github.com/${repo}/commit/${sha}`;

const statusIcon = (status: string, conclusion: string | null): string => {
  if (
    status === 'in_progress' ||
    (status === 'queued' && conclusion === null)
  ) {
    if (status === 'in_progress') {
      return 'running';
    }
    return 'queued';
  }
  if (status === 'skipped' || conclusion === 'skipped') {
    return 'skipped';
  }
  if (conclusion === 'failure') {
    return 'failure';
  }
  if (conclusion === 'success') {
    return 'success';
  }
  if (conclusion === 'cancelled') {
    return 'cancelled';
  }
  return status;
};

const renderEta = (run: IRunView): string => {
  if (run.status !== 'in_progress') {
    const d = run.durationSeconds;
    return d === undefined ? '' : formatDuration(d);
  }
  const elapsed = run.durationSeconds ?? 0;
  if (run.eta === null) {
    return `${formatDuration(elapsed)} · running`;
  }
  return `${formatDuration(elapsed)} · ${formatEta(
    run.eta.remainingSeconds,
    run.eta.expectedSeconds,
    elapsed
  )}`;
};

const jobEta = (job: IRunJobView, elapsedHint: number): string => {
  if (job.status === 'queued') {
    return 'queued';
  }
  if (job.status === 'skipped') {
    return 'skipped';
  }
  if (job.durationSeconds !== undefined && job.status === 'completed') {
    return formatDuration(job.durationSeconds);
  }
  if (job.eta === null || job.eta === undefined) {
    return job.status === 'in_progress' ? 'running' : '';
  }
  return formatEta(
    job.eta.remainingSeconds,
    job.eta.expectedSeconds,
    elapsedHint
  );
};

const renderStartTime = (isoUtc: string | undefined): string => {
  if (isoUtc === undefined || isoUtc.length === 0) {
    return '';
  }
  const label = formatLocalStart(isoUtc);
  if (label.length === 0) {
    return '';
  }
  return `<time class="local-start" datetime="${escapeHtml(isoUtc)}">${escapeHtml(label)}</time>`;
};

const notesForJob = (
  job: IRunJobView,
  notes: IStackProgressEvent[]
): IStackProgressEvent[] => {
  if (job.stackNames === undefined || job.stackNames.length === 0) {
    return [];
  }
  const allow = new Set(job.stackNames);
  return notes.filter(n => allow.has(n.stackName));
};

const renderJob = (run: IRunView, job: IRunJobView): string => {
  const kind = statusIcon(job.status, job.conclusion);
  const elapsed =
    job.startedAt === undefined || job.eta === null || job.eta === undefined
      ? 0
      : job.eta.expectedSeconds - job.eta.remainingSeconds;
  const cfn = notesForJob(job, run.progressNotes)
    .slice(-12)
    .reverse()
    .map(
      n =>
        `<div>${escapeHtml(n.at.slice(11, 19))} ${escapeHtml(n.stackName)} / ${escapeHtml(n.logicalId)} ${escapeHtml(n.status)}${
          n.statusReason !== undefined ? ` ${escapeHtml(n.statusReason)}` : ''
        }</div>`
    )
    .join('');
  const openCfn =
    job.status === 'in_progress' && cfn.length > 0
      ? `<div class="cfn show">${cfn}</div>`
      : cfn.length > 0
        ? `<div class="cfn">${cfn}</div>`
        : '';
  const start = renderStartTime(job.startedAt);
  const etaLabel = jobEta(job, elapsed);
  const timeBits = [
    start,
    etaLabel.length === 0 ? '' : escapeHtml(etaLabel)
  ].filter(bit => bit.length > 0);
  return `<div class="job" data-job-status="${escapeHtml(job.status)}">
      <span class="icon ${kind}" aria-label="${escapeHtml(kind)}"></span>
      <span>${escapeHtml(job.name)}</span>
      <span class="job-time">${timeBits.join(' · ')}</span>
    </div>${openCfn}`;
};

const renderRun = (run: IRunView): string => {
  const kind = statusIcon(run.status, run.conclusion);
  const open = run.status === 'in_progress' ? ' open' : '';
  const stale = run.stale === true ? '<span class="stale">stale</span>' : '';
  const shaLink =
    run.sha.length > 0 && run.sha !== 'unknown'
      ? `<a href="${escapeHtml(githubCommitUrl(run.repo, run.sha))}">${escapeHtml(shaShort(run.sha))}</a>`
      : escapeHtml(shaShort(run.sha));
  const hosts =
    run.hosts === undefined || run.hosts.length === 0
      ? ''
      : `<span>hosts: ${escapeHtml(run.hosts.join(', '))}</span>`;
  const envPill =
    run.env === null ? '' : `<span class="pill">${escapeHtml(run.env)}</span>`;
  const concl =
    run.conclusion === null
      ? ''
      : `<span class="pill">${escapeHtml(run.conclusion)}</span>`;
  const jobs = run.jobs.map(j => renderJob(run, j)).join('');
  const eta = renderEta(run);
  const etaHtml =
    eta.length === 0 ? '' : `<span class="elapsed">${escapeHtml(eta)}</span>`;
  return `<article class="run${run.status === 'in_progress' ? ' is-running' : ''}${run.conclusion === 'failure' ? ' is-fail' : ''}"${open} data-kind="${escapeHtml(run.kind)}" data-status="${escapeHtml(run.status)}">
    <button class="run-head" type="button" aria-expanded="${run.status === 'in_progress' ? 'true' : 'false'}">
      <span class="icon ${kind}"></span>
      <span>
        <span class="run-title">${escapeHtml(run.kind)}</span>
        ${envPill}${concl}${stale}
        <div class="meta">
          <span>${escapeHtml(run.repo)}</span>
          ${shaLink}
          <span>${escapeHtml(run.actor)}</span>
          <span>groups: ${escapeHtml(
            run.groups.length === 0 ? '(none)' : run.groups.join(', ')
          )}</span>
          ${hosts}
          <span>current: ${escapeHtml(run.currentStep ?? '')}</span>
        </div>
      </span>
      <span class="times">${renderStartTime(run.startedAt)}${etaHtml}</span>
    </button>
    <div class="jobs">${jobs}</div>
  </article>`;
};

const CSS = `
:root{--bg:#0d1117;--bg-muted:#161b22;--bg-inset:#010409;--fg:#e6edf3;--muted:#9198a1;--border:#30363d;--accent:#58a6ff;--success:#3fb950;--danger:#f85149;--attention:#d29922;--queued:#6e7681}
*{box-sizing:border-box}
html,body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 -apple-system,BlinkMacSystemFont,Segoe UI,Helvetica,Arial,sans-serif}
a{color:var(--accent);text-decoration:none}
a:hover{text-decoration:underline}
header{padding:1.1rem 1.4rem;border-bottom:1px solid var(--border);background:var(--bg-muted)}
header h1{margin:0;font-size:16px}
header .sub{color:var(--muted);font-size:12px;margin-top:.2rem}
main{padding:1.1rem 1.4rem 2.5rem}
.run{border:1px solid var(--border);border-radius:8px;background:var(--bg-muted);margin-bottom:.65rem;overflow:hidden}
.run.is-running{border-color:#9e6a0366}
.run.is-fail{border-color:#f8514944}
.run-head{display:grid;grid-template-columns:28px 1fr auto;gap:.55rem;padding:.75rem .9rem;width:100%;background:transparent;border:0;color:inherit;font:inherit;text-align:left;cursor:pointer}
.run-title{font-weight:600}
.meta{color:var(--muted);font-size:12px;display:flex;flex-wrap:wrap;gap:.35rem .7rem;margin-top:.2rem}
.pill{font-size:11px;border-radius:999px;padding:.05rem .45rem;border:1px solid var(--border);color:var(--muted);margin-left:.35rem}
.times{color:var(--muted);font-size:12px;font-variant-numeric:tabular-nums;display:flex;flex-direction:column;align-items:flex-end;gap:.15rem;text-align:right}
time.local-start{color:var(--muted)}
.jobs{display:none;border-top:1px solid var(--border);background:var(--bg-inset);padding:.55rem .75rem .85rem 2.15rem}
.run[open] .jobs{display:block}
.job{display:grid;grid-template-columns:22px 1fr auto;gap:.4rem;align-items:start;padding:.28rem .2rem;font-size:13px}
.job-time{color:var(--muted);font-size:12px}
.cfn{margin:.15rem 0 .45rem 1.4rem;border-left:2px solid #9e6a03;padding:.35rem .7rem;font:11.5px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--muted);display:none}
.cfn.show{display:block}
.stale{color:var(--attention);font-size:11px;font-weight:600;margin-left:.4rem}
.icon{width:16px;height:16px;border-radius:50%;display:inline-block;margin-top:2px;border:2px solid var(--queued)}
.icon.success{background:#238636;border-color:#238636}
.icon.failure{background:#da3633;border-color:#da3633}
.icon.running{border-color:var(--attention);border-top-color:transparent;animation:spin 1s linear infinite}
.icon.skipped{border-style:dashed}
.icon.queued{background:transparent}
@keyframes spin{to{transform:rotate(360deg)}}
.empty{color:var(--muted)}
`;

const JS = `
const stamp=root=>{
  const fmt=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',hour12:true});
  root.querySelectorAll('time.local-start').forEach(el=>{
    const raw=el.getAttribute('datetime');
    if(raw===null||raw.length===0) return;
    const t=Date.parse(raw);
    if(Number.isFinite(t)===true) el.textContent=fmt.format(new Date(t));
  });
};
const bind=()=>{
  stamp(document);
  document.querySelectorAll('.run-head').forEach(btn=>{
    btn.addEventListener('click',e=>{
      if(e.target.closest('a')) return;
      const run=btn.closest('.run');
      if(run.hasAttribute('open')){run.removeAttribute('open');btn.setAttribute('aria-expanded','false')}
      else{run.setAttribute('open','');btn.setAttribute('aria-expanded','true')}
    });
  });
};
const apply=html=>{
  const doc=new DOMParser().parseFromString(html,'text/html');
  const next=doc.querySelector('main');
  const cur=document.querySelector('main');
  if(next&&cur) cur.replaceWith(next);
  bind();
};
const connect=()=>{
  const proto=location.protocol==='https:'?'wss':'ws';
  const socket=new WebSocket(proto+'://'+location.host+'/ws');
  socket.onmessage=e=>apply(e.data);
  socket.onclose=()=>setTimeout(connect,2000);
};
bind();
connect();
`;

export const renderRunListHtml = (runs: IRunView[]): string => {
  const body =
    runs.length === 0
      ? '<p class="empty">No runs yet. POST /runs from local-ci.sh or deploy.sh.</p>'
      : runs.map(renderRun).join('');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Actions-run list</title>
<style>${CSS}</style>
</head>
<body>
<header>
  <h1>Actions-run list</h1>
  <div class="sub">127.0.0.1 · live /ws · CI and deploy are two runs</div>
</header>
<main>${body}</main>
<script>${JS}</script>
</body>
</html>`;
};
