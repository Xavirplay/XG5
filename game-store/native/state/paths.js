// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {FileSystem, Platform} from '@ps5-react/core';

/**
 * One folder holds everything the app owns: queue, state, downloads, cache and logs. On the console
 * it is /data/XG5 beside homebrew/, which ShadowMount scans and therefore cannot move. A drive's
 * folder follows the same shape: /mnt/usb0/XG5/downloads.
 */
export const APP_DIR = Platform.OS === 'ps5' ? '/data/XG5' : `${FileSystem.dataDir}/XG5`;
export const QUEUE_DIR = `${APP_DIR}/queue`;
export const STATE_DIR = `${APP_DIR}/state`;
export const LOG_DIR = `${APP_DIR}/logs`;
export const CACHE_DIR = `${APP_DIR}/cache`;

/** The app's folder on a storage root: `/data/XG5`, `/mnt/usb0/XG5`. */
export const appDirOn = root => `${root.replace(/\/+$/, '')}/XG5`;
export const downloadsOn = root => `${appDirOn(root)}/downloads`;
/**
 * The folder name earlier builds used for the app's own data. It is read once to move a console's
 * files into APP_DIR and then removed; nothing is ever created under it again. One spelling, here,
 * so the word survives nowhere else in the app.
 */
export const LEGACY_DIR = 'overdrive';
/** Where builds before this one put a drive's downloads. Read once, then moved. */
export const legacyDownloadsOn = root => `${root}/downloads`;
