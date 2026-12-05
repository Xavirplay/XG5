// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later.
import {DownloadFormats} from '@ps5-react/core';
import {t} from '../i18n/core.js';
import {formatBytes} from '../state/catalog.js';
import {driveName} from '../state/downloads.js';
import {MARGIN} from '../state/space.js';

export {preferredRelease} from './sources.js';

/** Whether this release extracts after downloading, so its drive holds archive and output at once. */
export function extractsRelease(release, root) {
  try {
    return Boolean(release?.parts?.length) || DownloadFormats.artifact(release, root)?.nextAction === 'extraction-required';
  } catch { return false; }
}

/**
 * Bytes `release` takes on `root` as the queue reserves them. An archive holds its download and its
 * unpacked output at once — the catalog's game size estimates the output until the engine reads the
 * archive — while a direct file needs itself alone. 0 when even the download's size is unknown.
 */
export function spaceNeeded(release, root, unpackedBytes = 0) {
  let artifact;
  // A release the queue cannot route fails when it is queued, with its own message.
  try { artifact = release?.parts ? undefined : DownloadFormats.artifact(release, root); } catch { artifact = undefined; }
  const extracts = Boolean(release?.parts?.length) || artifact?.nextAction === 'extraction-required';
  return ((release?.sizeBytes ?? 0) + (extracts ? unpackedBytes : 0)) || 0;
}

/** Whether the hero's main action can start a download, so focus starts there. */
export const canDownload = game => game.hasDownloads ?? (game.releases || []).some(release => release.url || release.manifestUrl || release.browserUrl);

/** What to do when the release does not fit on the chosen drive: another drive, or how much to free. */
export function spaceAdvice(roots, free, storage, need) {
  const other = roots.findIndex((root, i) => i !== storage && free[i] >= need + MARGIN);
  if (other >= 0) return t('download.space.otherDrive', {drive: driveName(roots[other]), size: formatBytes(free[other])});
  return t('download.space.free', {size: formatBytes(need + MARGIN - free[storage]), drive: driveName(roots[storage])});
}
