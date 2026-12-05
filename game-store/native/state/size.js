// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {formatNumber, t} from '../i18n/core.js';

const plain = {maximumFractionDigits: 1, useGrouping: false};

// Binary units, the way the hosts and the site label files: a part the site calls "4 GB" is 4 GiB
// (2^30 bytes), and the console's own game sizes read the same way. Picks the unit after rounding,
// so 999.6 MB reads "1 GB", not "1000 MB". Sizes are not grouped: a 4 TB drive reads "4096 GB".
export function formatSize(gb) {
  const mb = Math.round(gb * 1024);
  return mb < 1000 ? t('units.megabytes', {n: formatNumber(mb, plain)}) : t('units.gigabytes', {n: formatNumber(gb, plain)});
}

export const formatBytes = bytes => formatSize(bytes / 2 ** 30);
