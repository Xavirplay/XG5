// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.

/** A set has one password; never choose between conflicting volume passwords. */
export function archivePassword(release) {
  const sources = [release, ...(release.parts || []).flatMap(part => part.sources)];
  const passwords = new Set();
  for (const source of sources) {
    const value = source.archivePassword;
    if (value == null || value === '') continue;
    if (typeof value !== 'string' || value.length > 1024 || value.includes('\0'))
      throw new Error('Invalid archive password metadata.');
    passwords.add(value);
  }
  if (passwords.size > 1) throw new Error('Archive volumes have conflicting passwords. Choose another complete source.');
  if (passwords.size) return passwords.values().next().value;
  // These hosts encrypt every archive with their own site name and never say so in the catalog. A
  // password on an unencrypted archive is ignored, so the guess is safe to carry.
  const SITE_PASSWORDS = [['top2download', 'top2download.ir'], ['p30day', 'www.p30day.com']];
  const url = release.url || release.parts?.[0]?.sources?.[0]?.url || '';
  const site = SITE_PASSWORDS.find(([host]) => url.toLowerCase().includes(host));
  return site?.[1];
}
