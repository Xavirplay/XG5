// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {t} from '../i18n/core.js';
import {LEGACY_DIR, downloadsOn, legacyDownloadsOn} from './paths.js';
import {capturedVikingFile, describeVikingCapture, linkPageMetadata, validateVikingCapture, vikingLinkPage, VIKING_PREFIX} from './viking-capture.js';
import {MARGIN, spaceShortfall, stillNeeded} from './space.js';
import {archivePassword} from './archive-password.js';
import {readJSON} from './read-json.js';
import {mountedImages, shadowRequest as request, within} from './shadowmount.js';
import {cause, INCOMPLETE_PART, STALE_PARTIAL} from '../downloads/errors.js';

import {BrowserRequired, cancellation, createSourceResolver, sourceKind, webURL} from './download-sources.js';
import {active as backgroundActive, delegate as backgroundDelegate} from './background.js';
import {deletesPackages} from './package-cleanup.js';
import {formatBytes} from './catalog.js';
import {reportInstall} from './presence.js';

const ACTIVE = ['resolving', 'connecting', 'downloading', 'verifying', 'extracting', 'installing', 'pausing'];
/** Job states of a download that is waiting or running. */
export const BUSY = ['queued', ...ACTIVE];
/** Job states of a finished download. */
export const COMPLETE = ['downloaded', 'file-downloaded', 'installer-required', 'installed', 'extraction-required', 'extracted'];
const ADOPTED = 'A partial download from another source holds this name. Resume it from its original source, or delete it in Files.';const DELETED = 'Its partial files were deleted. Restart to download it again, or remove it.';
// A pause keeps only whole ranges, and a resume fetches again whatever was still open: as many
// ranges as there are connections. Small ranges keep that window short. A bigger file gets bigger
// ranges so the count stays under the engine's 65536 cap, which bounds the window from above.
const freshRange = total => Math.min(256*1024*1024, Math.max(1024*1024, Math.ceil((total || 0)/32768)));
const REMOVAL_CUT = 'The app closed while deleting its files. Delete it again.';

// Whether the queue can live in `stateDir`. A title left in the sandbox (no console access) sees
// /data through ShadowMountPlus 1.7's nullfs, where stat fails with EPERM: probing it there threw
// out of the constructor and closed the app right after the splash, so the queue stays in `dataDir`.
function durable(fs, stateDir) {
  try {
    fs.mkdir(stateDir, {recursive: true});
    fs.exists(`${stateDir}/downloads.json`);
    return true;
  } catch (error) {
    console.log(`[download-queue] ${stateDir} unavailable, queue kept in the app data: ${error.message}`);
    return false;
  }
}

/** The jobs of a saved queue as they resume. An entry that lost its fields is dropped, not the queue. */
/** A task saved before the one-folder layout: its paths move with its folders, once. */
export function retarget(job) {
  const from = legacyDownloadsOn(job.root), to = downloadsOn(job.root);
  const swap = value => typeof value === 'string' && (value === from || value.startsWith(`${from}/`))
    ? to + value.slice(from.length) : value;
  const swapArtifact = artifact => artifact && {...artifact, destination: swap(artifact.destination),
    directory: swap(artifact.directory)};
  return {...job,
    ...(job.artifact && {artifact: swapArtifact(job.artifact)}),
    ...(job.routing && {routing: swapArtifact(job.routing)}),
    ...(job.downloadDestination && {downloadDestination: swap(job.downloadDestination)}),
    ...(job.output && {output: swap(job.output)}),
    ...(job.publishTo && {publishTo: swap(job.publishTo)}),
    ...(job.published && {published: job.published.map(swap)}),
    ...(job.parts && {parts: job.parts.map(part => ({...part, destination: swap(part.destination)}))})};
}

function restore(saved) {
  return saved.jobs.slice(0, 32).filter(job => {
    const valid = job?.release?.id && job.root && job.artifact?.destination;
    if (!valid) console.log(`[download-queue] dropped an invalid queue entry ${job?.id ?? ''}`);
    return valid;
  }).map(job => {
    delete job.captureState; delete job.captureError;
    // A count's baseline belongs to the run that set it; the next run takes its own.
    delete job.settling; for (const part of job.parts || []) delete part.settling;
    // An install the app stopped watching may have finished: the page offers it again.
    if (job.state === 'installing') return {...job, state: 'installer-required'};
    // Its figures counted the extraction, which starts over: as paused, the job holds what a
    // downloaded archive still needs, not twice the extraction's size.
    if (job.state === 'extracting') job.written = job.total;
    // A delete the app closed during goes back to where it started, to be done again.
    if (job.state === 'removing') { job.state = job.removingFrom ?? 'failed'; job.error = REMOVAL_CUT; }
    delete job.phase; delete job.removingFrom;
    const interrupted = BUSY.includes(job.state);
    return {...job, state: interrupted ? 'paused' : job.state, error: interrupted ? 'Interrupted. Resume to continue.' : job.error,
      ...(interrupted && job.state !== 'pausing' && {restore: job.state === 'queued' ? 'queued' : 'running'})};
  });
}

/** App-owned queue: task lifetimes survive screen changes, but not process exit. */
/**
 * `stateDir` holds the queue. It belongs beside the downloads, not in the app's own data folder
 * (`dataDir`), which a reinstall wipes: a queue lost that way leaves its partial files without a task.
 * A queue still in the app data folder is moved there on load.
 */
export function createDownloadQueue({fs, downloads, http, formats, dataDir, stateDir = `${dataDir}/xg5`, platform, notifications, power, linking, sources, archives, packages, releasesOf, browserCapture,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms))}) {
  const legacy = `${dataDir}/${LEGACY_DIR}/downloads.json`;
  const directory = stateDir === `${dataDir}/xg5` || durable(fs, stateDir) ? stateDir : `${dataDir}/xg5`;
  const file = `${directory}/downloads.json`;
  const listeners = new Set();
  sources ??= createSourceResolver({http});
  const captures = new Map();
  let jobs = [];
  let active = null;
  let ticks = 0;
  let awake = false;

  // A save cut short by a forced close or a power cut can leave an empty or half-written file, and a
  // queue that cannot be read must never keep the app from opening. The candidates are read newest
  // first (both queue files exist when a build that saved in `dataDir` ran after one that moved it,
  // and `.tmp` is a save whose rename never ran); one that does not parse is kept aside for inspection,
  // and with none the queue starts empty while partial files are adopted again.
  // A drive that still holds the old "<root>/downloads" moves under the app's folder, once. A drive
  // that is not connected is left for the launch that finds it, and its tasks keep their old paths.
  const moveDownloads = root => {
    try {
      if (!fs.exists(legacyDownloadsOn(root)) || fs.exists(downloadsOn(root))) return;
      fs.mkdir(downloadsOn(root).slice(0, downloadsOn(root).lastIndexOf('/')), {recursive: true});
      fs.rename(legacyDownloadsOn(root), downloadsOn(root));
      console.log(`[migrate] ${legacyDownloadsOn(root)} -> ${downloadsOn(root)}`);
    } catch (error) { console.log(`[migrate] ${legacyDownloadsOn(root)} left in place: ${error.message}`); }
  };
  const modified = path => { try { return fs.stat(path)?.modified ?? 0; } catch { return 0; } };
  const candidates = [...new Set([file, `${file}.tmp`, legacy])].filter(path => { try { return fs.exists(path); } catch { return false; } })
    .sort((a, b) => modified(b) - modified(a));
  let stored = null;
  for (const path of candidates) {
    const saved = readJSON(fs, path, null, value => value?.version === 1 && Array.isArray(value.jobs),
      message => console.log(`[download-queue] ${message}`));
    if (saved) {
      for (const root of new Set(saved.jobs.map(job => job.root).filter(Boolean))) moveDownloads(root);
      jobs = restore(saved).map(retarget); stored = path; break;
    }
  }

  const snapshot = () => jobs.map(job => ({...job}));
  const emit = () => {
    // Rest mode would stop a download of several hours; stay awake only while one can run.
    const busy = captures.size > 0 || jobs.some(job => BUSY.includes(job.state));
    if (busy !== awake) { awake = busy; power.keepAwake(busy); }
    const value = snapshot();
    for (const listener of listeners) listener(value);
  };
  // A state change is synced before the rename, or a power cut right after could leave the queue
  // empty under its name. The progress saves made every few seconds while a download runs are not:
  // a sync runs on the interface's thread and can take seconds on the console, and losing one only
  // costs the progress since the last change, which the partial file's checkpoint still holds.
  const save = ({sync = true} = {}) => {
    fs.mkdir(directory, {recursive: true});
    fs.writeFile(`${file}.tmp`, JSON.stringify({version: 1, jobs}), {sync});
    fs.rename(`${file}.tmp`, file);
  };
  const change = () => { save(); emit(); };
  // Names a person reads on the drive: the game's own name, never a task id or a set hash. A second
  // task of the same game takes "-2" so two downloads never share a folder.
  const cleanName = text => String(text || '').replace(/[/\\:*?"<>|#\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  const folderBase = (title, fallback) => cleanName(title) || cleanName(fallback) || 'game';
  const freeFolder = (base, except) => {
    let name = base;
    for (let n = 2; jobs.some(job => job !== except
      && (job.folderName ?? folderBase(job.title, job.release?.filename)) === name); n++)
      name = `${base} - ${n}`;
    return name;
  };
  const folderName = job => job.folderName ??= freeFolder(folderBase(job.title, job.release?.filename), job);
  const homebrewName = folderName;
  const publishedImages = (job, images) => images.map((image, index) =>
    `${job.root}/homebrew/${homebrewName(job)}${index ? `-${index+1}` : ''}.${image.split('.').pop().toLowerCase()}`);
  // Moved now rather than at the next change, which a reinstall could come before. The old file is
  // renamed once the new one is saved, so it is never read again over a newer queue.
  if (legacy !== file && fs.exists(legacy)) {
    try {
      if (stored === legacy) save();
      fs.rename(legacy, `${legacy}.moved`);
    } catch (error) { console.log(`[download-queue] queue not moved to ${file}: ${error.message}`); }
  }
  if (stored === `${file}.tmp`) {
    try { save(); } catch (error) { console.log(`[download-queue] queue not saved to ${file}: ${error.message}`); }
  }
  // An image published by an earlier build stayed inside "<homebrew>/<name>-extracted/", where
  // ShadowMount never looks: it moves to the homebrew folder itself, once at launch.
  for (const job of jobs) {
    const folder = job.publishTo, image = job.artifact?.destination;
    if (job.state !== 'downloaded' || job.artifact?.nextAction !== 'shadowmount' || job.published
      || !folder?.endsWith('-extracted') || !image?.startsWith(`${folder}/`)) continue;
    try {
      if (!fs.exists(image)) continue;
      const [target] = publishedImages(job, [image]);
      if (fs.exists(target)) throw new Error(`${target} already exists`);
      storageIdentity(job);
      fs.rename(image, target);
      job.published = [target]; job.artifact.destination = target;
      console.log(`[download-queue] ${job.id}: the image moved out of its extraction folder to ${target}`);
      change();
    } catch (error) {
      console.log(`[download-queue] ${job.id}: an extracted image stays where it is: ${error.message}`);
    }
  }
  // Empty "<name>-extracted" folders in the homebrew folder are debris, from this build or an
  // earlier one whose image has moved out or whose job is long gone: they go at launch. One with
  // something in it stays for a person to judge.
  for (const root of new Set(jobs.map(job => job.root).filter(Boolean))) {
    let entries;
    try { entries = fs.readDir(`${root}/homebrew`); } catch { continue; }
    for (const entry of entries) {
      if (!entry.isDirectory || !entry.name.endsWith('-extracted')) continue;
      const folder = `${root}/homebrew/${entry.name}`;
      try { if (!fs.readDir(folder).length) fs.remove(folder); }
      catch (error) { console.log(`[download-queue] ${folder} stays: ${error.message}`); }
    }
  }
  const find = id => {
    const job = jobs.find(item => item.id === id);
    if (!job) throw new Error('Download is no longer in the queue.');
    return job;
  };

  // The engine names single files under "<root>/downloads"; this app keeps them in "<root>/XG5".
  const artifactOn = (artifact, root) => {
    const from = `${legacyDownloadsOn(root)}/`, to = `${downloadsOn(root)}/`;
    const swap = value => typeof value === 'string' && value.startsWith(from) ? to + value.slice(from.length) : value;
    return {...artifact, destination: swap(artifact.destination), directory: swap(artifact.directory)};
  };
  const artifactFor = (release, root, folder) => release.parts
    ? {directory: `${downloadsOn(root)}/sets/${folder}`,
      destination: `${downloadsOn(root)}/extracted/${folder}`, nextAction: 'extracted'}
    : artifactOn(formats.artifact(release, root), root);

  // Before any byte lands, a source that fails or wants a person in a browser is swapped for the next
  // alternative the page passed in, so the download carries on without asking. Space and drive
  // failures stay: another source would not fix them.
  function failOver(job, error) {
    if (job.written || job.parts?.some(part => part.written) || /space|storage|drive|disconnected/i.test(cause(error.message))) return false;
    while (job.fallbacks?.length) {
      const next = job.fallbacks.shift();
      const artifact = artifactFor(next, job.root, folderName(job));
      if (fs.exists(artifact.destination) || fs.exists(`${artifact.destination}.part`)
        || jobs.some(other => other !== job && other.artifact.destination === artifact.destination)) continue;
      job.message = t('downloads.switchedSource', {failed: job.release.provider, next: next.provider});
      job.release = {...next}; job.artifact = artifact; job.total = next.sizeBytes || null;
      for (const key of ['options', 'browserUrl', 'directURL', 'parts', 'partIndex', 'currentSource', 'downloadDestination', 'inspected', 'adopted']) delete job[key];
      job.error = ''; job.state = 'queued';
      return true;
    }
    return false;
  }

  // Some hosts' gateway answers every range HTTP 503 with Retry-After for a while. The engine honours
  // it with its connections down to a few, and the download sits at 0 MB/s for minutes; a new transfer
  // of the same link, which Pause and Resume start, goes on at full speed at once. So a download from
  // such a host that gets nothing for STALL_MS starts over by itself, from what it has written. A
  // third start in a row with nothing received asks the source for a new link; past STALL_RESTARTS
  // the engine's own retries decide.
  const STALL_MS = 90*1000;
  const STALL_RESTARTS = 10;
  function restartsAfterStall(job) {
    try { return /(?:^|\.)dlproxy\.uk$/.test(webURL(job.options?.url).host); }
    catch { return false; }
  }
  function stallWatch(job, task) {
    let moved = Date.now(), seen = -1;
    return progress => {
      const bytes = (progress.received || 0) + Math.max(progress.written || 0, progress.completedBytes || 0);
      if (bytes !== seen) {
        if (seen >= 0 && job.stalls) {
          console.log(`[download-queue] ${job.id}: receiving again after ${job.stalls} restart(s)`);
          delete job.stalls;
        }
        seen = bytes;
        moved = Date.now();
        return;
      }
      if (active?.restarting || Date.now()-moved < STALL_MS || !['connecting', 'downloading'].includes(progress.state)
        || !restartsAfterStall(job)) return;
      if ((job.stalls || 0) >= STALL_RESTARTS) return;
      job.stalls = (job.stalls || 0)+1;
      const relink = job.stalls % 3 === 0 && sourceKind(job.release) === 'filekeeper';
      console.log(`[download-queue] ${job.id}: nothing received for ${Math.round((Date.now()-moved)/1e3)} s (connections ${progress.connections || 0}, retries ${progress.retries || 0}); restart ${job.stalls} of ${STALL_RESTARTS}${relink ? ', with a new link from the source' : ''}`);
      if (relink) delete job.options;
      active.restarting = true;
      task.cancel();
    };
  }

  // A page host's signed link expires (HTTP 401/403) while the page still hands out a fresh one. The
  // native checkpoint names the file by size and validator, not URL, so the partial continues.
  // Twice per resume at most: a page whose links keep failing needs a person.
  function reresolve(job) {
    const source = job.parts ? job.currentSource : job.release;
    if ((job.reresolved || 0) >= 2 || ['direct', 'browser', 'datanodes', 'manifest', 'unavailable'].includes(sourceKind(source))) return false;
    job.reresolved = (job.reresolved || 0)+1;
    delete job.options;
    if (job.parts) delete job.parts[job.partIndex].options;
    job.error = ''; job.state = 'queued';
    return true;
  }

  // Downloading a PKG is the job done: the file moves to homebrew, where the console's installer and
  // the person can both reach it. Installing is a choice offered on the row and the game page.
  async function publishPackage(job) {
    const sources = (job.packages?.length ? job.packages : [job.downloadDestination || job.artifact.destination])
      .filter(Boolean);
    const target = `${job.root}/homebrew`;
    try { fs.mkdir(target, {recursive: true}); } catch (error) {
      console.log(`[download-queue] homebrew not created: ${error.message}`);
      return;
    }
    storageIdentity(job);
    const moved = [];
    for (const path of sources) {
      if (!fs.exists(path)) continue;
      if (path.startsWith(`${target}/`)) { moved.push(path); continue; }
      const name = path.slice(path.lastIndexOf('/') + 1);
      const dot = name.lastIndexOf('.');
      const base = dot > 0 ? name.slice(0, dot) : name;
      // A single downloaded package carries the feed's ".binary" name; the installer needs ".pkg".
      const extension = !/\.(pkg|fpkg)$/i.test(name) && job.state === 'installer-required' ? '.pkg'
        : dot > 0 ? name.slice(dot) : '';
      let destination = `${target}/${base}${extension}`, at = 2;
      while (fs.exists(destination)) destination = `${target}/${base}-${at++}${extension}`;
      try {
        fs.rename(path, destination);
        if (fs.exists(`${path}.complete`)) fs.rename(`${path}.complete`, `${destination}.complete`);
        moved.push(destination);
      } catch (error) { console.log(`[download-queue] ${name} not moved to homebrew: ${error.message}`); }
    }
    if (!moved.length) return;
    job.packages = moved;
    job.artifact.nextAction = 'downloaded';
    job.artifact.destination = moved[0];
    job.state = 'downloaded'; job.error = '';
    job.message = t('downloads.pkgReady', {path: moved[0]});
    // The folder an archive was extracted into held only the packages, which are out now.
    if (job.output?.startsWith(`${downloadsOn(job.root)}/extracted/`)) {
      try { if (!fs.readDir(job.output).length) await fs.removeAsync(job.output); }
      catch (error) { console.log(`[download-queue] ${job.output} stays: ${error.message}`); }
    }
    change();
  }

  // A PKG installs through the console's service when the person asks. A refused install leaves the
  // file in homebrew and the job as it was, to retry from the page or the file manager. A dump's
  // backport PKG patches the installed game for older firmware: it goes after the game, and a
  // console that refuses it (a firmware it does not target) still has the game.
  // A file the feed named ".binary" is still a package: the installer asks for a .pkg name, so it
  // is renamed in homebrew before the install (a job published before this fix recovers too).
  function asPackage(path) {
    if (!path || /\.(pkg|fpkg)$/i.test(path) || !fs.exists(path)) return path;
    const dot = path.lastIndexOf('.');
    const stem = dot > path.lastIndexOf('/') ? path.slice(0, dot) : path;
    let target = `${stem}.pkg`, at = 2;
    while (fs.exists(target)) target = `${stem}-${at++}.pkg`;
    try {
      fs.rename(path, target);
      if (fs.exists(`${path}.complete`)) fs.rename(`${path}.complete`, `${target}.complete`);
      return target;
    } catch (error) { console.log(`[download-queue] ${path} not renamed: ${error.message}`); return path; }
  }

  async function install(job) {
    const paths = (job.packages ?? [job.downloadDestination || job.artifact.destination]).map(asPackage);
    if (job.packages) { job.packages = paths; job.artifact.destination = paths[0] ?? job.artifact.destination; }
    // A set carries the base game and its extras — DLC packs, backports, an original-firmware copy —
    // and the archive's order puts extras first. The base installs first; an extra the console
    // refuses (often an empty placeholder: "The file is not a PKG") never stops the rest.
    const extra = path => /backport|original|dlc/i.test(path);
    const ordered = [...paths.filter(path => !extra(path)), ...paths.filter(extra)];
    try {
      for (const path of ordered) {
        job.state = 'installing'; job.written = 0; job.total = null; job.error = ''; job.message = ''; change();
        const task = packages.install({path, name: job.title});
        active.task = task;
        const off = task.subscribe(progress => { job.written = progress.written || 0; job.total = progress.total ?? null; emit(); });
        try {
          await task.done;
          console.log(`[download-queue] install completed ${path}`);
        } catch (error) {
          console.log(`[download-queue] install refused ${path}:`, error.message);
          // "The file is not a PKG" is what a damaged or half-written archive leaves behind; the
          // generic "install failed" hides that the download itself is the suspect.
          if (/not a PKG/i.test(error.message || '')) {
            error.message = `${error.message} — ${t('downloads.pkgNotValid')}`;
          }
          if (!extra(path) || ordered.every(extra)) throw error;
        } finally { off(); }
      }
      job.state = 'installed'; job.message = t('downloads.installed');
      countInstalled(job);
      notifications.show(t('downloads.notice.installed'), job.title);
      // The console has the game; the PKG is only taking room unless the setting keeps it. The folder
      // an archive was extracted into held only the packages: once they are gone, it goes too.
      if (deletesPackages()) {
        for (const path of paths) {
          try { await fs.removeAsync(path); }
          catch (error) { console.log(`[download-queue] installed package kept: ${error.message}`); }
        }
        if (job.output?.startsWith(`${downloadsOn(job.root)}/extracted/`)) {
          try { await fs.removeAsync(job.output); }
          catch (error) { console.log(`[download-queue] ${job.output} stays: ${error.message}`); }
        }
      }
    } catch (error) {
      // The download is still whole in homebrew: only the install failed.
      job.state = job.artifact.nextAction === 'downloaded' ? 'downloaded' : 'installer-required';
      job.error = error.message;
      job.message = t('downloads.installFailed');
      // The download-complete notice already fired, so a refusal here is otherwise invisible.
      notifications.show(t('downloads.installFailed'), job.title);
    }
    job.bytesPerSecond = 0; delete job.install; change();
  }
  // A finished install counts itself once per job; the server keeps it to one per console.
  const counted = new Set();
  const countInstalled = job => {
    if (!job.gameId || counted.has(job.id)) return;
    counted.add(job.id);
    reportInstall(job.gameId).catch(() => {});
  };
  const canInstall = () => Boolean(packages) && platform === 'ps5';

  async function execute(job) {
    let task;
    let unsubscribe;
    if (job.install) {
      try { await install(job); } finally { active = null; pump(); }
      return;
    }
    try {
      active.cancel = cancellation();
      const signal = active.cancel.signal;
      job.state = 'resolving'; job.error = ''; change();
      if (job.release.parts) {
        await executeSet(job, signal);
        return;
      }
      job.downloadDestination ||= job.artifact.destination;
      if (job.routing) finishRouting(job);
      if (!job.options) {
        if (job.release.manifestUrl) {
          const response = await http.request(job.release.manifestUrl, {maxBytes: 4*1024*1024, signal});
          if (!response.ok) throw new Error(`Manifest HTTP ${response.status}. Choose another source or retry.`);
          job.options = formats.manifest(await response.json());
        } else {
          if (!job.release.url && !job.release.browserUrl) throw new Error('This release has no download URL.');
          const resolved = job.directURL || sourceKind(job.release) !== 'direct'
            ? await sources.resolve(job.release, {signal, directURL: job.directURL})
            : {url: webURL(job.release.url).url};
          job.options = {...resolved, rejectHtml: true,
            // Only what the source reports is a size the engine can verify; the catalog's is an
            // advertised figure, shown as the total but never checked against the file.
            expectedBytes: resolved.expectedBytes || undefined,
            sha256: job.release.sha256 || undefined};
          delete job.directURL;
        }
        job.total = job.options.expectedBytes || job.release.sizeBytes || null;
        change();
      }
      if (job.state === 'pausing') return;
      const root = storageIdentity(job);
      if (!job.rootIdentity) { job.rootIdentity = root; change(); }
      const held = Math.max(job.written, fs.stat(`${job.downloadDestination}.part`)?.size || 0);
      // The hold is the honest peak: the download plus what it unpacks to, both on the drive at once.
      // A job the person forced past the warning still lands here — the extraction's own failure,
      // surfaced to the row, is the backstop when the estimate was low.
      const hold = (job.total ?? job.release.sizeBytes ?? 0) + (job.unpackBytes || 0) - held;
      if (!fs.exists(job.downloadDestination) && !job.force && fs.diskUsage(job.root).free < hold+MARGIN)
        throw new Error('Not enough space on the selected drive. Free space and retry.');
      fs.mkdir(job.artifact.directory, {recursive: true});
      // Tasks resolved by an earlier build may carry mirrors; one server keeps the heap's margin for images.
      active.transferring = true;
      const rangeBytes = fs.exists(`${job.downloadDestination}.part`)
        ? job.checkpointRangeBytes || job.options.rangeBytes || 16*1024*1024
        : freshRange(job.total);
      if (job.options.rangeBytes !== rangeBytes || job.checkpointRangeBytes !== rangeBytes) {
        job.options.rangeBytes = job.checkpointRangeBytes = rangeBytes;
        change();
      }
      // Background mode hands the file download to the daemon payload: the app becomes a viewer of
      // its status file, and closing the app or playing a game leaves the download running. The
      // delegate duck-types the engine's task, so everything below runs the same for both.
      if (backgroundActive()) {
        active.background = true;
        job.settling = true;
        task = backgroundDelegate({id: job.id, url: job.options.url, destination: job.downloadDestination,
          expectedBytes: job.options.expectedBytes, sha256: job.options.sha256, rangeBytes: job.options.rangeBytes});
      } else {
        job.settling = true;
        task = downloads.enqueue({...job.options, rejectHtml: true, mirrors: undefined, connections: 64, adaptive: true, rangeBytes: job.options.rangeBytes, destination: job.downloadDestination, storageRoot: job.root, recoverCompleted: true});
      }
      active.task = task;
      const stalled = active.background ? () => {} : stallWatch(job, task);
      unsubscribe = task.subscribe(progress => {
        // A pause keeps counting from the last tick: `written` is the bytes already on disk, and the
        // engine's resume reads them back. Writing `completedBytes` here instead zeroed the row,
        // because it counts only whole closed ranges and is 0 while any range is still open.
        if (ACTIVE.includes(progress.state) && job.state !== 'pausing') job.state = progress.state;
        if (job.state !== 'pausing') stalled(progress);
        // `written` is live (committed plus the bytes in open ranges); `completedBytes` counts only
        // ranges the checkpoint holds whole. The row follows the larger, and never steps back.
        const next = Math.max(progress.written || 0, progress.completedBytes || 0);
        // A resumed task starts from its checkpoint: take that first count as the baseline, so the row
        // continues with the file. Within the run the count only moves forward.
        if (job.settling) { if (next > 0) { job.written = next; delete job.settling; } }
        else job.written = Math.max(job.written || 0, next);
        job.total = progress.total ?? job.total;
        job.received = progress.received || 0; job.connections = progress.connections || 0;
        job.bytesPerSecond = progress.bytesPerSecond || 0;
        // Bytes kept from the partial mean its checkpoint matched this source: the file is the job's.
        if (job.written > 0) delete job.adopted;
        if (++ticks % 20 === 0) {
          delete job.launches;
          // The save writes on this thread, and under a full download even an unsynced write stalls
          // for tens of ms — so it runs at a third of the check's rate. A crash costs row progress
          // only: the partial's checkpoint holds the bytes.
          if (ticks % 60 === 0) { try { save({sync: false}); } catch (error) { job.error = `Queue save failed: ${error.message}`; task.cancel(); } }
          // The daemon's downloads skip the growing-file header check: it stops a bad archive in
          // seconds in-app, while a background job is only read by the app when it is done.
          if (!active.background && ['extraction-required', 'downloaded'].includes(job.artifact.nextAction)) checkHeaders(job, `${job.downloadDestination}.part`, task);
        }
        emit();
      });
      await task.done;
      if (job.artifact.nextAction === 'downloaded') route(job);
      job.state = job.artifact.nextAction === 'shadowmount' ? 'downloaded' : job.artifact.nextAction === 'downloaded' ? 'file-downloaded' : job.artifact.nextAction;
      job.written = job.total || job.written; job.bytesPerSecond = 0;
      // A system notice, since a download of tens of GB ends long after the user left the app's screens.
      if ((job.artifact.nextAction === 'extraction-required' || job.output) && archives) {
        await clearIncompleteExtraction(job);
        await extract(job, [job.downloadDestination]);
      }
      delete job.reresolved;
      // A PKG is a finished download: it moves to homebrew and the install is the person's choice.
      if (job.state === 'installer-required') await publishPackage(job);
      notifications.show(t('downloads.notice.complete'), job.title);
    } catch (error) {
      console.log('[download-queue] transfer stopped:', error.message);
      // Stopped by stallWatch: it starts over at once, as Pause and Resume would.
      if (active.restarting && job.state !== 'pausing' && !job.cancelling) {
        job.state = 'queued';
        job.error = '';
        return;
      }
      const browser = error instanceof BrowserRequired || /browser verification required/i.test(cause(error.message));
      // A direct link (Top2's CDN) answers with a web page when it hiccups or a proxy blocks it;
      // that host never needs a person, so the part is fetched again before asking for one.
      const directPage = browser && job.currentSource && sourceKind(job.currentSource) === 'direct';
      if (directPage && (job.browserRetries || 0) < 2 && job.state !== 'pausing' && !job.cancelling) {
        job.browserRetries = (job.browserRetries || 0) + 1;
        console.log(`[download-queue] ${job.id} answered with a page; retrying (${job.browserRetries}/2)`);
        delete job.options;
        if (job.parts) delete job.parts[job.partIndex].options;
        job.state = 'queued'; job.error = ''; job.message = t('downloads.retrying');
        return;
      }
      // A job that failed over or re-resolves is queued again; the pump below starts it.
      const retried = job.state !== 'pausing' && !job.cancelling && browser && active.transferring && reresolve(job);
      const switched = !retried && job.state !== 'pausing' && !job.cancelling && failOver(job, error);
      if (!retried && !switched && job.state !== 'pausing') {
        job.state = browser ? 'awaiting-browser' : 'failed';
        job.error ||= job.adopted && STALE_PARTIAL.test(cause(error.message)) ? ADOPTED : error.message;
        if (browser) { job.browserUrl = error.url || job.currentSource?.browserUrl || job.currentSource?.url || job.release.browserUrl || job.release.url; delete job.options;
          if (job.parts) delete job.parts[job.partIndex].options;
          // A set that stops on a page waits for a person; say so, since it is not a failure notice.
          // A single file from a host that outright needs a browser already opened it, so no notice.
          if (job.parts || (job.currentSource && sourceKind(job.currentSource) === 'direct'))
            notifications.show(t('downloads.notice.browser'), job.title); }
        else if (!job.cancelling) notifications.show(t('downloads.notice.failed'), job.title);
      }
    } finally {
      unsubscribe?.();
      if (job.state === 'pausing') job.state = 'paused';
      if (COMPLETE.includes(job.state)) delete job.launches;
      const restarted = active.restarting && job.state === 'queued';
      // A cancelled job holds the queue until its partial file is gone.
      if (job.cancelling) { try { await forget(job); } catch (error) { delete job.cancelling; job.error = error.message; } }
      active = null;
      try { change(); } catch (error) { job.error = `Queue save failed: ${error.message}`; emit(); }
      // A stalled download starts again before anything else queued does.
      pump(restarted ? job : undefined);
    }
  }

  // A growing download's headers are read until they say what it is, so an archive the console
  // cannot extract stops after its first bytes rather than after every volume. The read runs on the
  // render thread against a file the download is writing, so a kind it never recognizes stops the
  // retries at three; the finished file is inspected again by route().
  const inspections = new WeakMap();
  function checkHeaders(job, path, task) {
    const tries = inspections.get(job) || 0;
    if (job.inspected || tries >= 3 || !archives?.inspect || !fs.exists(path)) return;
    inspections.set(job, tries+1);
    const started = Date.now();
    const {kind, refusal} = archives.inspect([path]);
    if (Date.now()-started > 250) console.log(`[download-queue] header check took ${Date.now()-started} ms`);
    if (!kind) return;
    job.inspected = kind;
    if (refusal) { job.error = refusal; task.cancel(); }
  }

  // Catalogs without an extension type a release 'binary'; its bytes tell an archive, package or
  // image apart, and it then goes where a correctly typed download of that kind would.
  function route(job) {
    if (!archives?.inspect) return;
    const {kind, refusal} = archives.inspect([job.downloadDestination]);
    if (refusal) throw new Error(refusal);
    if (!kind) return;
    const artifact = artifactOn(formats.detected(job.release, job.root, kind), job.root);
    if (artifact.nextAction === 'extraction-required') { job.artifact = {...job.artifact, format: kind, nextAction: artifact.nextAction}; return; }
    if (fs.exists(artifact.destination)) throw new Error('Destination already exists. Choose another release or inspect the existing file.');
    fs.mkdir(artifact.directory, {recursive: true});
    job.routing = artifact; change();
    finishRouting(job);
  }

  // Idempotent, so a move cut short by the app closing completes on the next run.
  function finishRouting(job) {
    const from = job.downloadDestination, to = job.routing.destination;
    if (fs.exists(from)) fs.rename(from, to);
    if (fs.exists(`${from}.complete`)) fs.rename(`${from}.complete`, `${to}.complete`);
    job.artifact = job.routing; job.downloadDestination = to;
    delete job.routing; change();
  }

  // The game folder inside an extraction: follow a single chain of wrapper folders, or pick the one
  // folder that holds eboot.bin and sce_sys/param.json when an app zip put tools/ or docs/ beside it.
  const gameRoot = path => fs.exists(`${path}/eboot.bin`) && fs.exists(`${path}/sce_sys/param.json`);
  function gameFolder(output) {
    for (let depth = 0; depth <= 16; depth++) {
      if (gameRoot(output)) return output;
      let children;
      try { children = fs.readDir(output).filter(entry => entry.isDirectory && !entry.name.startsWith('.ps5-react')); }
      catch { return null; }
      if (children.length === 1) { output = `${output}/${children[0].name}`; continue; }
      // Ambiguous top level: only one child may claim to be a game, or the app picks nothing.
      const games = children.map(entry => `${output}/${entry.name}`).filter(gameRoot);
      return games.length === 1 ? games[0] : null;
    }
    return null;
  }

  // What the engine needs to extract `files` into the job's output folder.
  function extraction(job, files) {
    if (!archives) throw new Error('Archive extraction requires the updated PS5 React runtime.');
    // Jobs saved before passwords were catalogued keep their files and transfer identity.
    // Only hydrate the password of the same URL, never another release of the game.
    if (releasesOf) {
      const stored = job.release.parts ? job.release.parts.flatMap(part => part.sources) : [job.release];
      const current = releasesOf(job.gameId).flatMap(release => release.parts ? release.parts.flatMap(part => part.sources) : [release]);
      for (const source of stored) {
        const match = current.find(item => item.url && item.url === source.url && item.browserUrl === source.browserUrl);
        if (source.archivePassword == null && match?.archivePassword) source.archivePassword = match.archivePassword;
      }
    }
    const password = archivePassword(job.release);
    storageIdentity(job);
    const directory = `${downloadsOn(job.root)}/extracted`;
    fs.mkdir(directory, {recursive: true});
    job.output ||= `${directory}/${folderName(job)}`;
    if (job.publishTo && fs.exists(job.publishTo)) job.output = job.publishTo;
    return {sources: files, destination: job.output, ...(password !== undefined ? {password} : {}),
      maxBytes: fs.exists(job.output) ? 1024**4 : Math.min(1024**4, Math.max(1, fs.diskUsage(job.root).free-MARGIN))};
  }

  // Extracting while downloading leans on the RAR worker and its wait for each volume; only when that
  // machinery failed, or the updater took the archive task (a cancel the job did not ask for), is the set
  // The worker names a volume cut short; it is deleted so that resuming downloads that one again. One
  // that cannot be deleted stays complete, and the extraction's error stands.
  async function forgetPart(job, error) {
    const part = job.parts?.[Number(INCOMPLETE_PART.exec(error.message)?.[1]) - 1];
    if (!part) return false;
    try { await Promise.all(['', '.complete'].map(suffix => fs.removeAsync(part.destination+suffix))); }
    catch (failure) { console.log('[download-queue] incomplete volume not deleted:', failure.message); return false; }
    part.completed = false; part.written = 0; delete part.options;
    return true;
  }

  // Archives carry the source site's file names, invisible characters included (a zero-width space
  // rides in their URLs), and the console installs from these paths. A name is cleaned to plain
  // letters, digits, dot, dash and underscore; a taken name gets a number. Unchanged names stay put.
  const cleanExtracted = (dir, name) => {
    const clean = name.replace(/[^a-z0-9_.-]/gi, '_');
    if (clean === name) return `${dir}/${name}`;
    let target = clean, at = 2;
    while (fs.exists(`${dir}/${target}`)) target = `${clean}-${at++}`;
    fs.rename(`${dir}/${name}`, `${dir}/${target}`);
    return `${dir}/${target}`;
  };

  // A failed extraction that ran out of space leaves a partial output folder. Freeing room and
  // retrying starts the unpack again from those folders, so the old fragment goes first; the
  // downloaded parts are never touched.
  const SPACE_ERROR = /not enough (?:room|space)|no space left|ENOSPC/i;
  async function clearIncompleteExtraction(job) {
    if (!job.extractIncomplete) return;
    delete job.extractIncomplete;
    try {
      if (job.output && fs.exists(job.output)) {
        await fs.removeAsync(job.output);
        console.log(`[download-queue] ${job.id}: removed the partial extraction at ${job.output}`);
      }
    } catch (error) { console.log(`[download-queue] ${job.id}: partial extraction stays: ${error.message}`); }
  }

  async function extract(job, files, depth = 0) {
    const options = extraction(job, files);
    // While it extracts, the job's bytes count the extraction, so every progress bar, percentage and time
    // left shows it as it shows a download. Its inputs' size stands in for the output's until the engine
    // says what they unpack to. The download's figures come back once it ends.
    const downloaded = {written: job.written, total: job.total};
    let estimate = files.reduce((sum, path) => sum+(fs.stat(path)?.size || 0), 0) || null;
    job.state = 'extracting'; job.written = 0; job.total = estimate; job.bytesPerSecond = 0; change();
    let sample = {at: Date.now(), bytes: 0};
    const report = bytes => {
      const now = Date.now();
      // Until it ends the bar stops short of full: the output may outgrow the estimate.
      job.written = estimate ? Math.min(bytes, estimate * 0.99) : bytes;
      if (now - sample.at >= 1000) {
        const speed = (bytes - sample.bytes) * 1000 / (now - sample.at);
        job.bytesPerSecond = job.bytesPerSecond ? job.bytesPerSecond * 0.7 + speed * 0.3 : speed;
        sample = {at: now, bytes};
      }
      emit();
    };
    // Once every file is decoded the engine flushes and syncs what it wrote (phase "finishing"), which
    // can take minutes: the bar is full and the row says so rather than sitting at 99%. Engines from
    // before the phase never report it.
    // An engine that knows what the files unpack to (RAR sets: often well over the archive's size) gives
    // the bar its real end.
    const follow = progress => {
      if (progress.total && progress.total !== estimate) job.total = estimate = progress.total;
      // The headers name the exact output as they are read: refuse with the real numbers before the
      // write fills the drive — the download stays on disk for a later extract.
      if (progress.total && !exactChecked && fs.diskUsage(job.root).free < progress.total + MARGIN) {
        exactChecked = true;
        job.error = `Not enough room to extract: needs ${formatBytes(progress.total + MARGIN)}, the drive has ${formatBytes(fs.diskUsage(job.root).free)} free. The download is kept — free room and resume.`;
        change();
        active.task.cancel();
      }
      if (progress.phase !== 'finishing') { report(progress.written || 0); return; }
      if (job.phase === 'finishing') return;
      job.phase = 'finishing'; job.bytesPerSecond = 0;
      if (job.total) job.written = job.total;
      emit();
    };
    let result, exactChecked = false;
    try {
      // Extracted games are about as large as their archives: refuse now rather than at the limit.
      if (!fs.exists(job.output) && fs.diskUsage(job.root).free < (estimate || 0)+MARGIN)
        // The download stays whole for a later extract: the row (and the toast) names where it is.
        throw new Error(`Not enough room to extract: the download is kept at ${job.artifact.directory}. Free about ${formatBytes((estimate || 0)+MARGIN)} and resume.`);
      const task = archives.extract(options);
      active.task = task;
      const off = task.subscribe(follow);
      // The engine reports a failed extraction on the result instead of rejecting it. Ignoring that
      // field let a disk that ran out mid-extract end in a row that said "extracted".
      try { result = await task.done; } finally { off(); }
      if (result.error) throw new Error(result.error);
    } catch (error) {
      // The row's own space message is written before the engine is cancelled, so both carry it.
      if (SPACE_ERROR.test(`${error?.message || error} ${job.error || ''}`)) job.extractIncomplete = true;
      if (await forgetPart(job, error)) downloaded.written = job.parts.reduce((sum, part) => sum+part.written, 0);
      throw error;
    } finally {
      Object.assign(job, downloaded, {bytesPerSecond: 0});
      delete job.phase;
    }
    // The extraction's top-level names are cleaned before anything routes on them, so every path the
    // app publishes or installs is plain; artifacts recorded under an old name follow the rename.
    const renamed = new Map();
    for (const entry of fs.readDir(job.output)) {
      const clean = entry.name.replace(/[^a-z0-9_.-]/gi, '_');
      if (clean === entry.name) continue;
      let target = clean, at = 2;
      while (fs.exists(`${job.output}/${target}`)) target = `${clean}-${at++}`;
      fs.rename(`${job.output}/${entry.name}`, `${job.output}/${target}`);
      renamed.set(entry.name, target);
    }
    if (renamed.size) result.artifacts = (result.artifacts || []).map(path => {
      const at = path.indexOf('/');
      const head = at < 0 ? path : path.slice(0, at);
      return renamed.has(head) ? `${renamed.get(head)}${at < 0 ? '' : path.slice(at)}` : path;
    });
    // The inputs go when the extraction routed into something usable; an unrecognized lone file keeps them.
    let keepInputs = false;
    const images = (result.artifacts || []).filter(path => /\.(ffpfsc|ffpfs|ffpkg|exfat)$/i.test(path));
    if (images.length) {
      // ShadowMount scans the homebrew folder itself, not the folders in it: an image left inside
      // "<homebrew>/<name>-extracted/" is never mounted. So the image file is moved out to the
      // homebrew folder, named as a downloaded image would be; the archive's other files stay put.
      const targets = publishedImages(job, images);
      // A target already there while its image is still in the extraction is another file: kept.
      if (targets.some((target, index) => fs.exists(target) && fs.exists(`${job.output}/${images[index]}`)))
        throw new Error('Extracted destination already exists; preserve it and inspect before retrying.');
      fs.mkdir(`${job.root}/homebrew`, {recursive: true});
      storageIdentity(job);
      images.forEach((image, index) => fs.exists(`${job.output}/${image}`) && fs.rename(`${job.output}/${image}`, targets[index]));
      job.published = targets;
      countInstalled(job);
      // The archive's other files stay where it was extracted; deleting the job removes that folder.
      // Once the images are out, a folder with nothing left in it is debris: it goes at once.
      job.publishTo = job.output;
      try { if (!fs.readDir(job.output).length) await fs.removeAsync(job.output); }
      catch (error) { console.log(`[download-queue] ${job.output} stays: ${error.message}`); }
      job.artifact.nextAction = 'shadowmount'; job.artifact.destination = targets[0];
      job.state = 'downloaded'; job.message = t('downloads.extractedReady', {parts: job.parts ? 'all' : 'one'});
    } else {
      // A set that unpacks into one more archive (zips holding the game's .7z) routes nowhere below:
      // its inputs go first to make room, then the inner archive extracts like any other download.
      // One extra pass; something nested deeper is not a game the console can install. The inputs
      // only go once the engine recognizes the inner file — a name alone never deletes them.
      // The engine's completion receipt sits beside the extracted files and is not something the
      // archive produced.
      const only = (() => {
        let dir = job.output;
        for (let step = 0; step <= 2; step++) {
          let entries;
          try { entries = fs.readDir(dir).filter(entry => !entry.name.startsWith('.ps5-react')); }
          catch { return null; }
          if (entries.length !== 1) return null;
          const path = `${dir}/${entries[0].name}`;
          if (!entries[0].isDirectory) return path;
          dir = path;
        }
        return null;
      })();
      const nested = only && /\.(?:7z|zip|rar|tar(?:\.(?:gz|bz2|xz|zst))?|tgz)$/i.test(only) ? only : null;
      const recognized = only ? archives.inspect([only]).kind : '';
      if (nested && depth < 1 && recognized) {
        await clearInputs(job, files);
        if (!files.some(path => fs.exists(path))) {
          // The engine refuses a destination that already holds the outer extraction, so the inner
          // archive gets a fresh folder beside it; the old shell goes once the inner one landed.
          const container = job.output;
          let destination = `${container} - unpacked`;
          for (let n = 2; fs.exists(destination); n++) destination = `${container} - unpacked ${n}`;
          job.output = destination; change();
          console.log(`[download-queue] ${job.id}: extracting the ${recognized} inside the download`);
          try {
            return await extract(job, [nested], depth + 1);
          } catch (error) {
            job.output = container;
            throw error;
          } finally {
            if (job.output !== container) {
              try { await fs.removeAsync(container); }
              catch (error) { console.log(`[download-queue] outer folder not deleted: ${error.message}`); }
            }
          }
        }
      }
      // One file the bytes of which admit to nothing is nothing the app can route or install: its
      // volumes stay, so it can be inspected or taken to a PC instead of losing both.
      keepInputs = Boolean(only) && !recognized;
      job.state = 'extracted'; job.message = t('downloads.extractedTo', {path: job.output});
      const packaged = (result.artifacts || []).filter(path => /\.(pkg|fpkg)$/i.test(path));
      const folder = packaged.length ? null : gameFolder(job.output);
      if (packaged.length) {
        // The pkg files themselves sit inside the archive's folders and keep their names at any depth:
        // each is cleaned in place, so the console never sees an install path with the site's junk.
        job.packages = packaged.map(path => {
          const at = path.lastIndexOf('/');
          return at < 0 ? cleanExtracted(job.output, path)
            : cleanExtracted(`${job.output}/${path.slice(0, at)}`, path.slice(at + 1));
        });
        job.state = 'installer-required'; job.message = t('downloads.packagesExtracted', {path: job.output});
      } else if (folder) {
        // A game folder (eboot.bin and sce_sys/param.json) installs through ShadowMount from homebrew,
        // which it scans; left under downloads/extracted it never reached the home screen.
        const destination = `${job.root}/homebrew/${job.release.filename.replace(/[^a-z0-9_.-]/gi, '_')}-app`;
        fs.mkdir(`${job.root}/homebrew`, {recursive: true});
        if (fs.exists(destination)) throw new Error('Extracted destination already exists; preserve it and inspect before retrying.');
        storageIdentity(job); fs.rename(folder, destination);
        if (folder !== job.output) await fs.removeAsync(job.output);
        job.output = destination; job.publishTo = destination;
        countInstalled(job);
        job.artifact.nextAction = 'shadowmount'; job.artifact.destination = destination;
        job.state = 'downloaded'; job.message = t('downloads.extractedReady', {parts: job.parts ? 'all' : 'one'});
      }
    }
    // The archives stay: when the app's own unpack or the console's install fails, the person can
    // extract them with another tool. Only the engine's completion receipts go.
    if (!keepInputs) await dropReceipts(job, files);
  }

  async function dropReceipts(job, files) {
    try { await Promise.all(files.map(path => fs.removeAsync(`${path}.complete`))); }
    catch (error) { console.log('[download-queue] receipts not removed:', error.message); }
  }

  // Saved before the inputs go: a job still 'extracting' after a crash would download them again.
  async function clearInputs(job, files) {
    change();
    try {
      await Promise.all(files.flatMap(path => [path, `${path}.complete`]).map(path => fs.removeAsync(path)));
      if (job.release.parts) await fs.removeAsync(setDirectory(job));
    } catch (error) {
      console.log('[download-queue] archive not deleted:', error.message);
      job.message = `${job.message} ${t('downloads.archiveNotDeleted', {error: error.message})}`;
    }
  }

  const setDirectory = job => job.artifact?.directory ?? `${downloadsOn(job.root)}/sets/${folderName(job)}`;

  // What the volumes still need plus room for their extraction. The feed's set total stands in until
  // every volume is measured; only a set that states none projects its unknown volumes from the
  // largest known one (16 x 4 GiB read a 16-volume set that way and refused games that fit).
  function setNeed(job, extracted = 0) {
    const sizes = job.parts.map(item => item.total ?? item.options?.expectedBytes ?? null);
    const known = sizes.reduce((sum, size) => sum + (size || 0), 0);
    const unknown = sizes.filter(size => size == null).length;
    const largest = Math.max(0, ...sizes.filter(Boolean));
    const total = sizes.every(Boolean) ? known : job.release.sizeBytes || known + largest * unknown;
    const written = job.parts.reduce((sum, item) => sum + (item.written || 0), 0);
    return Math.max(0, total * 2 - written - extracted);
  }

  // Everything a finished job put on its drive, receipts and sidecars included. Only paths inside the
  // app's own folders qualify: an image or folder under homebrew/, or an entry of a downloads/ category.
  // An extraction starts under downloads/extracted before moving to homebrew/, and one retried into a
  // folder that was already there leaves its first run behind. A path another task owns stays. A path
  // ShadowMount gives the job's title never joins: once the job's file is gone, that is another dump.
  function ownedPaths(job) {
    const managed = path => {
      const parts = path.startsWith(`${job.root}/`) ? path.slice(job.root.length+1).split('/') : [];
      return !parts.some(part => ['', '.', '..'].includes(part))
        && ((parts[0] === 'homebrew' && parts.length >= 2)
          || (parts[0] === 'XG5' && parts[1] === 'downloads' && parts.length >= 4));
    };
    const extracted = job.output && `${downloadsOn(job.root)}/extracted/${folderName(job)}`;
    // An image is published beside its extraction folder, not inside it, so both are the job's: the
    // published image, and the extraction folder the archive's other files stay in.
    const staging = job.output?.startsWith(`${job.root}/homebrew/`) ? job.output : null;
    const paths = [job.artifact.destination, job.downloadDestination, job.output, job.publishTo, extracted, staging,
      ...job.published || [], ...job.packages || [], job.release.parts && setDirectory(job)]
      .filter(Boolean).flatMap(path => [path, ...['.complete', '.complete.tmp', '.part', '.resume', '.resume.tmp'].map(suffix => path+suffix)]);
    return [...new Set(paths)].filter(path => managed(path)
      && !jobs.some(other => other !== job && [other.artifact.destination, other.downloadDestination, other.output, other.publishTo]
        .some(owned => owned && (owned === path || owned.startsWith(`${path}/`)))));
  }

  async function executeSet(job, signal) {
    if (job.release.unavailableReason) throw new Error(job.release.unavailableReason);
    const root = storageIdentity(job);
    if (!job.rootIdentity) job.rootIdentity = root;
    fs.mkdir(job.artifact.directory, {recursive: true});
    // A marker beside the volumes: if a shutdown eats the queue file, the app can find this download
    // again and offer to restore it instead of the parts sitting there orphaned.
    try { fs.writeFile(`${job.artifact.directory}/job.json`,
      JSON.stringify({gameId: job.gameId, releaseId: job.release.id, root: job.root, title: job.title})); }
    catch (error) { console.log(`[download-queue] recovery marker not written: ${error.message}`); }
    // The archive's own file name, so the volumes can be unRARed by any tool if the app's unpack or
    // install fails; a source without a name still gets part-N.bin.
    job.parts ||= job.release.parts.map(part => {
      const url = String(part.sources?.[0]?.url || '').split(/[?#]/)[0];
      let name = '';
      try { name = decodeURIComponent(url.slice(url.lastIndexOf('/') + 1)).replace(/[^a-z0-9_.-]/gi, '_'); }
      catch { name = ''; }
      return {number: part.number,
        destination: `${job.artifact.directory}/${/\.[a-z0-9]{2,5}$/i.test(name) ? name : `part-${part.number}.bin`}`,
        written: 0, completed: false};
    });
    // The catalog's set total, so the bar has a total before any volume reports its own. The parts
    // themselves carry none: a part's size is only known from the file, and the engine checks it.
    if (job.release.sizeBytes && !job.total) job.total = job.release.sizeBytes;
    for (let index = 0; index < job.parts.length; index++) {
      job.partIndex = index;
      const part = job.parts[index];
      if (job.state === 'pausing') return;
      // A finished volume was verified when it completed; queueing it again would only re-read it.
      if (part.completed && fs.exists(part.destination)) continue;
      if (part.completed) { part.completed = false; part.written = 0; delete part.options; }
      job.state = 'resolving'; job.message = t('downloads.part', {part: index + 1, parts: job.parts.length}); active.transferring = false; change();
      const source = job.release.parts[index].sources[part.sourceIndex || 0]; job.currentSource = source;
      if (!part.options) {
        const resolved = await sources.resolve(source, {signal, directURL: job.directURL, size: true});
        part.options = {...resolved, expectedBytes: resolved.expectedBytes || undefined,
          sha256: source.sha256 || undefined};
        delete job.directURL; change();
      }
      if (job.state === 'pausing') return;
      storageIdentity(job);
      if (!fs.exists(part.destination) && fs.diskUsage(job.root).free < setNeed(job)+MARGIN)
        throw new Error('Not enough space for the remaining volumes and their extraction. Free space and resume.');
      active.transferring = true;
      const rangeBytes = fs.exists(`${part.destination}.part`)
        ? part.checkpointRangeBytes || part.options.rangeBytes || 32*1024*1024
        : freshRange(job.total);
      if (part.options.rangeBytes !== rangeBytes || part.checkpointRangeBytes !== rangeBytes) {
        part.options.rangeBytes = part.checkpointRangeBytes = rangeBytes;
        change();
      }
      part.settling = true;
      const task = downloads.enqueue({...part.options, rejectHtml: true, connections: 64, adaptive: true,
        destination: part.destination, storageRoot: job.root, recoverCompleted: true});
      active.task = task;
      const stalled = stallWatch(job, task);
      const off = task.subscribe(progress => {
        // As a single file: a pause keeps counting the bytes on disk, and the resumed task's first
        // count is the baseline, so a volume never drops to zero when paused.
        if (ACTIVE.includes(progress.state) && job.state !== 'pausing') job.state = progress.state;
        if (job.state !== 'pausing') stalled(progress);
        // As a single file: the checkpoint's count is the baseline, then the run only moves forward.
        const next = Math.max(progress.written || 0, progress.completedBytes || 0);
        if (part.settling) { if (next > 0) { part.written = next; delete part.settling; } }
        else part.written = Math.max(part.written || 0, next);
        part.total = progress.total ?? part.total;
        // Resumed ranges can overshoot the volume by a few bytes; a row reading "105 of 104 GB" reads broken.
        if (part.total != null) part.written = Math.min(part.written, part.total);
        job.written = job.parts.reduce((sum, item) => sum+item.written,0);
        // Once every volume is measured the sum is the truth (the engine's own ranged-GET total).
        // Until then the feed's set total stands in; only a set that states none projects its
        // unknown volumes from the largest known one — which read a 16-volume set as 16 x 4 GiB.
        const sizes = job.parts.map(item => item.total);
        const known = sizes.reduce((sum, size) => sum + (size || 0), 0);
        const unknown = sizes.filter(size => size == null).length;
        const largest = Math.max(0, ...sizes.filter(size => size != null));
        job.total = sizes.every(size => size != null) ? known
          : job.release.sizeBytes || (known || largest ? known + largest * unknown : null);
        job.received = progress.received || 0; job.connections = progress.connections || 0;
        job.bytesPerSecond = progress.bytesPerSecond || 0;
        if (++ticks % 20 === 0) {
          delete job.launches;
          // Same as the single-file path: the write stalls under a full download, so it runs at a
          // third of the check's rate, and a crash costs row progress only.
          if (ticks % 60 === 0) { try { save({sync: false}); } catch (error) { job.error = `Queue save failed: ${error.message}`; task.cancel(); } }
          if (index === 0) checkHeaders(job, `${part.destination}.part`, task);
        }
        emit();
      });
      let result;
      try { result = await task.done; } finally { off(); }
      part.written = result.written ?? part.written;
      if (part.total != null) part.written = Math.min(part.written, part.total);
      job.written = job.parts.reduce((sum,item) => sum+item.written,0);
      part.completed = true;
      delete job.browserRetries;
      // A mid-set part skips the power-cut-safe sync write: it stalls the interface for ~140 ms
      // under a full download, and the part's checkpoint holds its bytes. The set's end syncs.
      if (job.parts.every(item => item.completed)) change();
      else { try { save({sync: false}); } catch { emit(); } emit(); }
      const refusal = index === 0 && archives?.inspect([part.destination]).refusal;
      if (refusal) throw new Error(refusal);
    }
    if (job.state === 'pausing') return;
    // A volume the drive holds short of what the server said (a file cut, a copy interrupted) would
    // extract as a partial game; stop before the unpack instead.
    const short = job.parts.find(part => {
      const size = fs.stat(part.destination)?.size;
      return typeof size === 'number' && part.total != null && size < part.total;
    });
    if (short) throw new Error(`Part ${short.number} of ${job.parts.length} is incomplete. Resume to fetch it again.`);
    await clearIncompleteExtraction(job);
    await extract(job, job.parts.map(part => part.destination));
    if (job.state === 'installer-required') await publishPackage(job);
    notifications.show(t('downloads.notice.complete'), job.title);
  }

  // Whether the bytes a stopped job wrote are gone from its drive, deleted outside the app.
  function lostPartial(job) {
    const kept = path => fs.exists(path) || fs.exists(`${path}.part`);
    if (job.parts) return job.parts.some(part => (part.written || part.completed) && !kept(part.destination));
    return job.written > 0 && !kept(job.downloadDestination || job.artifact.destination);
  }

  // The downloads on `root` that write without the user acting first: queued or running. A paused
  // job holds nothing: it may never resume, and resuming re-checks the space before every volume.
  // Three paused games used to reserve their full download plus extraction and refuse a game that fit.
  // A failed job, or one waiting for a browser, holds nothing until it is retried, and the retry checks
  // the space again. Neither does a stopped job whose partial was deleted outside the app, since only
  // a restart downloads it again: its row says so.
  function holding(root) {
    const lost = jobs.filter(job => job.root === root && ['paused', 'failed'].includes(job.state) && lostPartial(job));
    const unmarked = lost.filter(job => job.error !== DELETED);
    for (const job of unmarked) job.error = DELETED;
    if (unmarked.length) change();
    return jobs.filter(job => job.root === root && BUSY.includes(job.state) && !lost.includes(job));
  }

  function pump(first) {
    if (active || captures.size) return;
    const job = first?.state === 'queued' ? first : jobs.find(item => item.state === 'queued');
    if (!job) return;
    active = {job, task: null};
    void execute(job);
  }

  // The bytes this task wrote, which another disk mounted at the same path would not have. The app's
  // own folder and marker files do not count: a drive is proven by a volume or a download checkpoint.
  const ownFiles = job => job.release.parts
    ? (job.parts || []).some(part => fs.exists(part.destination) || fs.exists(`${part.destination}.part`))
    : fs.exists(`${job.artifact.destination}.part`) || fs.exists(`${job.artifact.destination}.resume`);

  function storageIdentity(job) {
    const info = fs.stat(job.root);
    if (!info?.isDirectory) throw new Error('Storage disconnected. Reconnect the selected drive.');
    if (typeof info.device !== 'string' || typeof info.inode !== 'string') throw new Error('Storage identity is unavailable. Update the runtime.');
    const identity = `${info.device}:${info.inode}`;
    if (job.rootIdentity && job.rootIdentity !== identity) {
      // The internal drive cannot be swapped. Its identity changes when a task was saved by a version
      // that ran inside ShadowMountPlus 1.7's sandbox, which shows /data through a mount of its own
      // (another device number), and is read now from outside it.
      // A USB drive gets a new device number every time it is plugged back in, so a changed identity
      // is not proof of another disk: the task's own files still being there is.
      if (job.root !== '/data' && !ownFiles(job)) throw new Error('Storage changed. Reconnect the original drive.');
      job.rootIdentity = identity;
    }
    return identity;
  }

  // The partial files discarding `job` deletes, once the checks that refuse to have passed.
  function partialFiles(job) {
    storageIdentity(job);
    if (!job.rootIdentity) throw new Error('This older task has no storage identity. Preserve and inspect its partial files.');
    // Never discard a final file or its verification receipt.
    if (fs.exists(job.parts?.[job.partIndex]?.destination || job.downloadDestination || job.artifact.destination)) throw new Error('A final file exists. Retry to verify and recover it.');
    const destination = job.parts?.[job.partIndex]?.destination || job.downloadDestination || job.artifact.destination;
    const paths = ['.part', '.resume', '.resume.tmp', '.complete', '.complete.tmp']
      .map(suffix => destination+suffix);
    for (const path of paths) {
      const info = fs.stat(path);
      if (info && !info.isFile) throw new Error(`Cannot discard a non-file: ${path}`);
    }
    return paths;
  }

  // A set's volumes, complete or not, and their sidecars all live in its own folder, which goes whole,
  // and so does what it extracted while downloading until that was published. Nothing another task
  // owns goes.
  function setFiles(job) {
    storageIdentity(job);
    if (!job.rootIdentity) throw new Error('This older task has no storage identity. Preserve and inspect its partial files.');
    const extracted = job.output?.startsWith(`${downloadsOn(job.root)}/extracted/`) && !job.publishTo ? [job.output] : [];
    return [setDirectory(job), ...extracted].filter(path => !jobs.some(other => other !== job
      && [other.release.parts && setDirectory(other), other.output, other.publishTo, other.artifact.destination, other.downloadDestination]
        .some(owned => owned && (owned === path || owned.startsWith(`${path}/`)))));
  }

  // A delete the engine refuses keeps the files, and says so.
  const removePath = path => fs.removeAsync(path).catch(error => { throw new Error(`Its files were not deleted: ${error.message}`); });
  const removeAll = paths => Promise.all(paths.map(removePath));

  // A file of several GB takes seconds to delete, so deletes run off the render thread. Meanwhile the job
  // reads 'removing', which no action accepts, so a second press or a retry cannot race the delete. After
  // it the job is back in its state for the caller to move on, with what `work` resolved; a failed delete
  // leaves it there with the failure as its error. Saved first, so a forced close mid-delete brings it
  // back as it was.
  async function removing(job, work) {
    const state = job.state;
    job.state = 'removing'; job.removingFrom = state;
    try { change(); } catch { emit(); }
    let result;
    try { result = await work(); } catch (error) {
      console.log(`[download-queue] ${job.id} not deleted:`, error.message);
      job.state = state; delete job.removingFrom; job.error = error.message;
      try { change(); } catch { emit(); }
      throw error;
    }
    job.state = state; delete job.removingFrom;
    return result;
  }

  const onOriginalStorage = job => { try { storageIdentity(job); return true; } catch { return false; } };

  async function forget(job) {
    // A task that never reached native storage owns no partial file. One whose drive is gone or was
    // replaced is still forgotten, its partial files left where they are, and so is one that took over
    // a partial file another source may have written. A cancelled set takes its complete volumes too.
    if ((job.rootIdentity || job.written) && !job.adopted && onOriginalStorage(job)) {
      const paths = job.release.parts ? setFiles(job) : partialFiles(job);
      // A cancelled task never runs again: a queued one waits as paused, so neither the queue nor a
      // launch after a forced close starts it.
      if (job.state === 'queued') job.state = 'paused';
      await removing(job, () => removeAll(paths));
    }
    const previous = jobs;
    jobs = jobs.filter(item => item !== job);
    try { save(); } catch (error) { jobs = previous; throw error; }
  }

  async function shadowRequest(route, body = {}) {
    if (platform !== 'ps5') throw new Error('ShadowMount registration requires a PS5.');
    return request(http, route, body);
  }

  // ShadowMount's game for a job: the image or folder it downloaded (or one inside it), or, once
  // ShadowMount moved that away, the same title it manages; null when it has none. While the job's file
  // is there, a title elsewhere is another install of the game, not the job's to mark installed or uninstall.
  // A release of another region is registered under the title its image holds (PPSA21567 for a catalog's
  // PPSA21564): ShadowMount's image list finds the job's mounted image by path, and its param.json names
  // the title, kept as `consoleTitleId`. Asked per title, never through the full game list (`games`):
  // ShadowMountPlus 1.7beta4 builds that list inside SceShellCore from every installed game and PKG, and
  // 0.0.103, which asked for it at launch, crashed whole consoles.
  async function registered(job) {
    const paths = [job.artifact.destination, job.output, job.publishTo].filter(Boolean);
    const info = title => shadowRequest('games/info', {title_id: title})
      .catch(error => { if (/HTTP 404/.test(error.message)) return null; throw error; });
    const listed = await info(job.consoleTitleId ?? job.titleId);
    if (within(listed?.path, paths, job.root)) return listed;
    for (const image of await mountedImages(shadowRequest, paths, job.root).catch(() => null) ?? []) {
      const title = mountedTitle(image);
      if (!title || title === listed?.title_id) continue;
      const game = await info(title);
      if (within(game?.path, paths, job.root)) { job.consoleTitleId = title; return game; }
    }
    return !fs.exists(job.artifact.destination) && listed?.managed ? listed : null;
  }

  // The title of the game a mounted image holds, from its param.json at the mount's root or in a folder
  // just below it. Null when neither has one.
  function mountedTitle(image) {
    const titleIn = folder => { try { return JSON.parse(fs.readFile(`${folder}/sce_sys/param.json`)).titleId || null; } catch { return null; } };
    let folders = [];
    try { folders = fs.readDir(image.mount_point).filter(entry => entry.isDirectory).map(entry => `${image.mount_point}/${entry.name}`); }
    catch { /* an unreadable mount names no title */ }
    for (const folder of [image.mount_point, ...folders]) {
      const title = titleIn(folder);
      if (title) return title;
    }
    return null;
  }

  // The engine's disk usage keeps only statfs's block size, block count and available blocks; ShadowMount
  // reads the rest, so the log shows free blocks (the system's reserve included) beside available ones.
  async function logStorage(log) {
    try {
      const {mounts = []} = await shadowRequest('storage');
      for (const mount of mounts) {
        log(`statfs ${mount.mount_point} (${mount.source}, ${mount.filesystem}): total ${mount.total_bytes}, free ${mount.free_bytes}, available ${mount.available_bytes}, used ${mount.used_bytes}`);
      }
    } catch (error) { log(`storage not read: ${error.message}`); }
  }

  // The deleteFromDisk running for each job.
  const deletions = new WeakMap();

  // Everything a finished job left, after ShadowMount let go of it. Resolves the uninstall's error when
  // ShadowMount kept the title but the files went.
  async function deleteJob(job) {
    const log = message => console.log(`[download-queue] delete ${job.id}: ${message}`);
    const paths = ownedPaths(job);
    let uninstall = null;
    if (job.artifact.nextAction === 'shadowmount' && platform === 'ps5') {
      const check = () => mountedImages(shadowRequest, paths, job.root).catch(error => {
        throw new Error(`ShadowMount could not say whether the image is mounted, so its files were kept: ${error.message}`);
      });
      let mounted = await check();
      if (mounted === null) log('ShadowMount is not running, so none of its files is mounted');
      else {
        let released = false;
        // Undefined when ShadowMount cannot be asked; null when it has no game for this job.
        const game = await registered(job).catch(error => { log(`game info failed: ${error.message}`); return undefined; });
        log(game ? `ShadowMount game ${game.title_id} at ${game.path}, runtime ${game.runtime_path || 'none'}, installed ${game.installed}, managed ${game.managed}, mounted ${game.mounted}`
          : `ShadowMount ${game === null ? 'has no game' : 'was not asked about the game'} of ${job.titleId}`);
        log(mounted.length ? `mounted: ${mounted.map(image => image.path).join(', ')}` : 'none of its files is mounted');
        // Uninstall first, so the home screen keeps no tile pointing at a missing image.
        if (game !== null) {
          try { await shadowRequest('games/uninstall', {title_id: game?.title_id ?? job.installedTitleId ?? job.titleId}); log('uninstalled'); released = true; }
          catch (error) {
            log(`uninstall failed: ${error.message}`);
            const unknown = /HTTP 404/.test(error.message);
            // An installed game runs from these files: deleting them would leave its tile broken. One
            // ShadowMount could not be asked about may be installed, unless the uninstall says it does not know it.
            if (game?.installed || (game === undefined && !unknown)) throw new Error(`ShadowMount did not uninstall it, so its files were kept: ${error.message}`);
            if (!unknown) uninstall = error;
          }
        }
        // Each mounted image is unmounted under the title ShadowMount knows it by: the job's game when
        // that is the image, else the one the image holds.
        const titles = new Set(mounted.map(image => (game && within(game.path, [image.path], job.root) ? game.title_id : mountedTitle(image))));
        if (game?.mounted) titles.add(game.title_id);
        titles.delete(null);
        for (const title of titles) {
          await shadowRequest('games/unmount', {title_id: title}).then(() => { log(`unmounted ${title}`); released = true; }, error => log(`unmount of ${title} failed: ${error.message}`));
        }
        // ShadowMount uninstalls after answering, so a mount it just released may take a few seconds to go.
        for (let attempt = 0; mounted.length && released && attempt < 5; attempt++) {
          if (attempt) await wait(1000);
          mounted = await check() ?? [];
        }
        if (mounted.length) {
          log(`still mounted: ${mounted.map(image => image.path).join(', ')}`);
          throw new Error(`ShadowMount still has ${mounted[0].path} mounted, so its files were kept. Close any game and try again; if it stays mounted, delete the game from ShadowMount's web page (port 10101), which unmounts it first.`);
        }
      }
    }
    // What a deletion freed is read from the drive: walking an extracted game's thousands of files to
    // sum them would hold the interface's thread, so a folder is logged without its size.
    const before = fs.diskUsage(job.root).free;
    for (const path of paths) {
      if (!fs.exists(path)) continue;
      const info = fs.stat(path);
      await removePath(path);
      log(`deleted ${path}${info?.isDirectory ? ' (folder)' : `, ${info?.size || 0} bytes`}`);
    }
    const after = fs.diskUsage(job.root).free;
    log(`${job.root} free went from ${before} to ${after} bytes (${after - before} freed)`);
    if (platform === 'ps5') void logStorage(log);
    const previous = jobs;
    jobs = jobs.filter(item => item !== job);
    try { save(); } catch (error) { jobs = previous; throw error; }
    emit();
    return uninstall;
  }

  // ShadowMount registers a scanned image only once no game is open, so after XG5 closes: the
  // job learns it was installed from ShadowMount on a later visit, not from the scan request. One
  // request at a time, so ShadowMount never answers several at once.
  async function markInstalled(candidates) {
    let found = false;
    let learned = false;
    for (const job of candidates) {
      const known = job.consoleTitleId;
      const game = await registered(job);
      learned ||= job.consoleTitleId !== known;
      if (!game?.installed || !jobs.includes(job) || job.state !== 'downloaded') continue;
      job.state = 'installed'; job.message = t('downloads.installed'); job.error = ''; job.installedTitleId = game.title_id;
      found = true;
    }
    if (found || learned) change();
    return found;
  }

  async function checkInstalls(id) {
    const candidates = jobs.filter(job => job.state === 'downloaded' && job.artifact.nextAction === 'shadowmount' && (id === undefined || job.id === id));
    if (platform !== 'ps5' || !candidates.length) return false;
    try { return await markInstalled(candidates); }
    catch (error) { console.log('[download-queue] ShadowMount install check failed:', error.message); return false; }
  }
  // Asked only when the Downloads screen or a game's page opens, never at launch; while a check runs,
  // another ask shares it.
  let syncing = null;
  const syncInstalls = id => syncing ??= checkInstalls(id).finally(() => { syncing = null; });

  // What was running or waiting when the app closed carries on, unless its drive is missing or
  // changed, or it was running at each of the last two launches without progress (a crash loop,
  // say an extraction that runs out of memory).
  let running;
  for (const job of jobs.filter(item => item.restore)) {
    const was = job.restore;
    delete job.restore;
    try { storageIdentity(job); fs.diskUsage(job.root); } catch { continue; }
    if (was === 'running' && (job.launches || 0) >= 2) continue;
    if (was === 'running') { job.launches = (job.launches || 0)+1; running = job; }
    job.state = 'queued'; job.error = '';
  }
  if (jobs.some(job => job.state === 'queued')) { change(); pump(running); }

  function stopCapture(job) {
    const session = captures.get(job.id);
    if (session) { captures.delete(job.id); session.cancel.cancel(); session.task?.cancel(); }
    delete job.captureState; delete job.captureError;
  }

  function continueJob(job, url, verifiedOptions) {
    if (job.state !== 'awaiting-browser' || active?.job === job) return;
    webURL(url);
    // Nothing was written yet, so what is left is a few bytes at most: deleted in place.
    if (!(job.parts?.[job.partIndex]?.written ?? job.written) && job.rootIdentity && !job.adopted) {
      for (const path of partialFiles(job)) if (fs.exists(path)) fs.remove(path);
    }
    // Complete fallible storage checks while capture still owns the job, so a handoff error
    // reaches the recovery modal. A captured file has already passed its HTTP range check.
    if (job.parts) job.parts[job.partIndex].options = verifiedOptions;
    job.options = job.parts ? undefined : verifiedOptions;
    job.directURL = verifiedOptions ? undefined : url;
    stopCapture(job);
    delete job.reresolved; job.message = ''; job.error = '';
    job.state = 'queued'; change(); pump(job);
  }

  async function captureBrowser(job, source, session) {
    const current = () => captures.get(job.id) === session && jobs.includes(job) && job.state === 'awaiting-browser';
    let handingOff = false;
    try {
      const linkPage = vikingLinkPage(source);
      console.log(linkPage ? '[browser-capture] link page; any Vikingfile file' : '[browser-capture] reading public file metadata');
      const metadata = linkPage ? linkPageMetadata(source) : await describeVikingCapture(http, source, session.cancel.signal);
      if (!current()) return;
      session.task = browserCapture.capture({prefix: VIKING_PREFIX, suffix: `/${metadata.filename}`, timeoutSeconds: 180});
      job.captureState = 'capturing'; change();
      console.log('[browser-capture] capture submitted; opening browser');
      if (!linking?.openURL(webURL(job.browserUrl).url)) throw new Error('The browser could not open. Retry or enter the final file link.');
      const result = await session.task.done;
      if (!current()) return;
      job.captureState = 'validating'; change();
      console.log('[browser-capture] link captured; validating one-byte range');
      const validated = await validateVikingCapture(http, result.url, linkPage ? capturedVikingFile(result.url, metadata) : metadata, session.cancel.signal);
      if (!current()) return;
      // Keep the selected release/destination identity, while giving the native transfer an exact size.
      source.sizeBytes = validated.expectedBytes;
      if (!job.parts) job.total = validated.expectedBytes;
      // The person is still in the browser and can't see the app, so tell them it's safe to come back.
      notifications.show(t('downloads.notice.captured'), job.title);
      console.log('[browser-capture] file validated; handing off to queue');
      handingOff = true;
      continueJob(job, validated.url, {url: validated.url, expectedBytes: validated.expectedBytes,
        sha256: source.sha256 || undefined, rejectHtml: true});
      console.log('[browser-capture] handoff finished; state:', job.state);
    } catch (error) {
      if (!current() && !(handingOff && jobs.includes(job) && job.state === 'queued' && active?.job !== job)) return;
      console.log('[browser-capture] failed:', error.message);
      session.cancel.cancel(); session.task?.cancel(); captures.delete(job.id);
      job.state = 'awaiting-browser';
      job.captureState = 'failed'; job.captureError = error.message; change(); pump();
    }
  }

  return {
    snapshot,
    subscribe(listener) { listeners.add(listener); listener(snapshot()); return () => listeners.delete(listener); },
    /** Packages extracted by an older build: move them to homebrew, finish the job, drop the volumes. */
    async settlePackages() {
      for (const job of jobs.filter(item => item.state === 'installer-required' && item.packages?.length)) {
        try { await publishPackage(job); }
        catch (error) { console.log(`[download-queue] ${job.id} not settled: ${error.message}`); }
      }
    },
    /** `alternatives`: other sources of the game, best first, tried in order if this one can't start.
     * `force`: the person saw the space warning and chose to continue — the shortfall checks stand down
     * for this job, and the extraction's own failure (surfaced to the row) is the backstop. */
    enqueue(game, release, root, alternatives = [], force = false) {
      const id = `${game.id}/${release.id}`;
      const existing = jobs.find(job => job.id === id);
      if (existing) return existing.id;
      if (release.unavailableReason) throw new Error(release.unavailableReason);
      const folder = freeFolder(folderBase(game.title, release.filename));
      const artifact = artifactFor(release, root, folder);
      if (jobs.some(job => job.artifact.destination === artifact.destination)) throw new Error('Another queued release owns this filename.');
      // This usually happens when folders were emptied by hand: an extracted folder left EMPTY is
      // fine to fill again, but real files — the last download or an unfinished one — are never
      // overwritten. A set's destination is its extraction folder; a single's is the file itself.
      if (fs.exists(artifact.destination)) {
        const emptyFolder = release.parts && (() => {
          try { return !fs.readDir(artifact.destination).length; } catch { return false; }
        })();
        if (!emptyFolder) throw new Error('Destination already exists. Choose another release or inspect the existing file.');
      }
      // A partial file no task owns was left by a queue that lost its task: the app was reinstalled,
      // or the console stopped before the queue saved. This release would write exactly there, so the
      // new task takes it over: the transfer resumes it only when its checkpoint matches this source.
      // Until then it may be another source's with the same filename, so Cancel and Restart keep it.
      const orphan = fs.exists(`${artifact.destination}.part`);
      if (jobs.length === 32) jobs = jobs.filter(job => !COMPLETE.includes(job.state));
      if (jobs.length === 32) throw new Error('Queue has 32 unfinished downloads. Finish or remove one first.');
      if (release.sizeBytes && !force) {
        const pending = holding(root);
        const held = orphan ? Math.min(fs.stat(`${artifact.destination}.part`)?.size || 0, release.sizeBytes) : 0;
        const need = stillNeeded({release, artifact, total: release.sizeBytes, written: held});
        const shortfall = spaceShortfall(root, need, fs.diskUsage(root).free, pending);
        if (shortfall) throw new Error(shortfall);
      }
      // Bounded: downloads.json keeps every job, and four fallbacks cover a game's usable hosts.
      const unpackBytes = game.sizeGb && (artifact.nextAction === 'extraction-required' || release.parts?.length)
        ? Math.round(game.sizeGb * 2 ** 30) : 0;
      jobs.push({id, gameId: game.id, titleId: game.titleId || game.id, title: game.title, release: {...release},
        requestedId: release.id, folderName: folder, fallbacks: alternatives.slice(0, 4).map(item => ({...item})),
        root, artifact, unpackBytes, state: 'queued', written: 0, total: release.sizeBytes || null, error: ''});
      try {
        if (orphan) Object.assign(jobs.at(-1), {rootIdentity: storageIdentity(jobs.at(-1)), adopted: true});
        change();
      } catch (error) { jobs.pop(); throw error; }
      pump(); return id;
    },
    pause(id) {
      const job = find(id);
      if (job.state === 'queued') job.state = 'paused';
      else if (active?.job === job && ACTIVE.includes(job.state)) {
        job.state = 'pausing'; active.cancel?.cancel(); active.task?.cancel();
      }
      change();
    },
    /** Installs a downloaded PKG again, after the console refused it or the app closed while installing. */
    install(id) {
      const job = find(id);
      const ready = job.state === 'installer-required' || (job.state === 'downloaded' && job.packages?.length);
      if (!ready || !canInstall()) return;
      job.install = true; job.state = 'queued'; job.error = ''; change(); pump();
    },
    get installs() { return canInstall(); },
    resume(id) {
      const job = find(id);
      if (job.state !== 'paused' && job.state !== 'failed') return;
      // A link saved for a part that then failed may be why it failed (a dead or mistyped URL);
      // resuming resolves it from the release again.
      delete job.directURL; delete job.reresolved;
      job.state = 'queued'; job.error = ''; change(); pump();
    },
    async restart(id) {
      const job = find(id);
      if (!['paused', 'failed', 'awaiting-browser'].includes(job.state) || active?.job === job) return;
      if (job.adopted) throw new Error(ADOPTED);
      const paths = !(job.parts?.[job.partIndex]?.completed) && (job.options || job.rootIdentity || job.written || fs.exists(job.artifact.destination+'.part') || fs.exists(job.artifact.destination+'.resume')) ? partialFiles(job) : [];
      stopCapture(job);
      if (paths.length) await removing(job, () => removeAll(paths));
      delete job.directURL; delete job.reresolved;
      if (job.parts?.[job.partIndex] && !job.parts[job.partIndex].completed) {
        job.parts[job.partIndex].written = 0; delete job.parts[job.partIndex].options;
        delete job.parts[job.partIndex].checkpointRangeBytes; delete job.parts[job.partIndex].settling;
      }
      job.written = job.parts ? job.parts.reduce((sum,part) => sum+part.written,0) : 0;
      job.bytesPerSecond = 0; delete job.options; delete job.checkpointRangeBytes; delete job.inspected; delete job.settling;
      job.state = 'queued'; job.error = ''; change(); pump();
    },
    remove(id) {
      const job = find(id);
      if (!['paused', 'failed', 'awaiting-browser', ...COMPLETE].includes(job.state) || active?.job === job) return;
      stopCapture(job);
      // Removing queue metadata never deletes files, and works with disconnected disks. The recovery
      // marker goes too: a deliberately removed job is not offered for restore afterwards.
      if (job.release.parts) { try { fs.remove(`${job.artifact.directory}/job.json`); } catch { /* the folder may be gone */ } }
      const previous = jobs;
      jobs = jobs.filter(item => item !== job);
      try { save(); } catch (error) { jobs = previous; throw error; }
      emit(); pump();
    },
    /**
     * Uninstalls a finished game from ShadowMount and, once ShadowMount's image list shows none of the
     * task's paths mounted, deletes everything the task put on its drive and forgets it. A ShadowMount
     * that does not answer mounts nothing, so the files go. Each step is logged.
     */
    async deleteFromDisk(id) {
      const job = find(id);
      // A second Delete while one runs ends with it, so Files confirms the delete only once it is done.
      if (deletions.has(job)) return deletions.get(job);
      if (!COMPLETE.includes(job.state)) return;
      const deletion = (async () => {
        // A replaced drive mounted at the same path holds someone else's files.
        storageIdentity(job);
        const uninstall = await removing(job, () => deleteJob(job));
        if (uninstall) throw new Error(`Deleted from disk, but ShadowMount did not uninstall it: ${uninstall.message}`);
      })().finally(() => deletions.delete(job));
      deletions.set(job, deletion);
      return deletion;
    },
    openBrowser(id) {
      const job = find(id);
      if (job.state !== 'awaiting-browser') return;
      const source = job.parts ? job.currentSource : job.release;
      if (browserCapture && (sourceKind(source) === 'vikingfile' || vikingLinkPage(source))) {
        if (captures.has(id)) return;
        if (captures.size || active) throw new Error('Wait for the current queue task before opening Vikingfile, so its captured link can start immediately.');
        const session = {cancel: cancellation(), task: null};
        captures.set(id, session); job.captureState = 'preparing'; delete job.captureError; change();
        void captureBrowser(job, source, session);
        return;
      }
      if (!linking?.openURL(webURL(job.browserUrl).url)) throw new Error('The browser could not open. Open this source on another device.');
      job.message = t('downloads.afterVerification'); change();
    },
    cancelBrowserCapture(id, {manual = false} = {}) {
      const job = find(id);
      stopCapture(job);
      if (manual) job.captureState = 'failed';
      change(); pump();
    },
    continueWithURL(id, url) { continueJob(find(id), url); },
    /** Marks finished images (all, or job `id`'s) ShadowMount has installed since as installed; false when none or it can't be asked. */
    syncInstalls,
    /** Frees the engine's one archive task, for the updater: a set extracting while it downloads extracts after its download instead. */
    async yieldArchives() {
      const streamed = active?.streamed;
      if (streamed) { streamed.task.cancel(); await streamed.done; }
    },
    /** Whether the queue keeps the console awake: some download is queued or running. */
    get awake() { return awake; },
    /** Discards the partial file and forgets the task; an active one is paused first. */
    async cancel(id) {
      const job = find(id);
      if (COMPLETE.includes(job.state) || job.state === 'removing') return;
      if (active?.job === job) {
        job.cancelling = true; this.pause(id);
        // A delegated download also drops out of the daemon's run: the command deletes the job
        // there, and the queue line goes out of the file so it cannot be ingested again.
        if (active.background) active.task?.remove?.();
        return;
      }
      stopCapture(job); await forget(job); emit(); pump();
    },
    async register(id) {
      const job = find(id);
      if (job.artifact.nextAction !== 'shadowmount' || !COMPLETE.includes(job.state)) return;
      try {
        // Already installed (ShadowMount ran while XG5 was closed): nothing to scan. Versions
        // without game info still scan.
        if (await markInstalled([job]).catch(() => false)) return;
        const version = await shadowRequest('version');
        if (!version.capabilities?.includes('rescan')) throw new Error('This ShadowMount version has no rescan API. Use its automatic scan.');
        await shadowRequest('scan', {reset_attempts: false});
        job.message = t('downloads.installRequested'); job.error = '';
      } catch (error) { job.error = error.message; }
      change();
    },
  };
}
