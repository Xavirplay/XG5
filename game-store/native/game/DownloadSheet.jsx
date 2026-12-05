// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {useEffect, useMemo, useState} from 'react';
import {Http, Text, View, useIsFocused} from '@ps5-react/core';
import {t, useT, useLocale} from '../i18n/index.js';
import {formatBytes} from '../state/catalog.js';
import {Button} from '../ui/Button.jsx';
import {FocusRing} from '../ui/FocusRing.jsx';
import {Icon} from '../ui/Icon.jsx';
import {PlatformBadge} from '../ui/PlatformBadge.jsx';
import {SideSheet} from '../ui/SideSheet.jsx';
import {colors} from '../ui/colors.js';
import {createSourceResolver} from '../state/download-sources.js';
import {preferredRelease, providerSections} from './sources.js';

// Header probes for real part sizes; the catalog's number is only a hint for many hosts.
const sources = createSourceResolver({http: Http});

/**
 * The console versions of a title, PS5 first: one row per platform card, and a platform with several
 * regions gets a row each, told apart by its title ID. `here` is the entry the page was opened from.
 */
function versionsFor(editions, here) {
  const rank = edition => (edition.platform === 'ps5' ? 0 : 1);
  return [...editions].sort((a, b) => rank(a) - rank(b)
    || Number(b.id === here.id) - Number(a.id === here.id) || a.id.localeCompare(b.id));
}

// The PS Store's tag for one platform, sized for a sheet row. Sizes stay on the links below, where
// the download actually comes from, rather than beside the PS5 mark.
function VersionRow({edition, twins, here}) {
  const t = useT();
  const focused = useIsFocused();
  const detail = edition.platform === 'ps5' ? t('downloadSheet.native') : t('downloadSheet.backward');
  return (
    <>
      <FocusRing />
      <PlatformBadge platforms={[edition.platform]} />
      <View className="flex-1 gap-0.5">
        <Text className="font-sans text-[15px] font-semibold text-fg">
          {t(edition.platform === 'ps5' ? 'downloadSheet.ps5' : 'downloadSheet.ps4')}
          {/* Two entries of one platform differ by region and title ID, so both are named. */}
          {twins ? <Text className="text-muted">{`  ${edition.id}`}</Text> : null}
        </Text>
        <Text style={{color: focused ? colors.fg : colors.muted}} className="w-[380px] font-sans text-sm truncate">{detail}</Text>
      </View>
      {/* A fixed slot: the mark sits in the same column whether or not this row carries it. */}
      <View className="w-5 items-center">
        {here ? <Icon name="check" size={18} color={colors.fg} /> : null}
      </View>
    </>
  );
}

// The source rows' face: what the row downloads, the title ID it belongs to, its size, and the mark
// for the one that downloads first. A set states its volume count; its size is the volumes' sum when
// every one is known.
function LinkRow({release, recommended, here, titleId}) {
  const t = useT();
  const focused = useIsFocused();
  const ink = focused ? colors.fg : colors.muted;
  const parts = release.parts?.length ?? 0;
  const size = release.sizeBytes ? formatBytes(release.sizeBytes) : null;
  const detail = [
    // The label's own "N parts" tail goes: the count below is the set's real one.
    release.label ? editionOf(release.label).replace(/\s*·\s*\d+\s+parts?$/i, '') : null,
    release.format === 'archive-set' ? null : t('sources.kind.package'),
    parts ? t('sources.parts', {count: parts}) : null,
    size,
  ].filter(Boolean).join(' · ');
  return (
    <>
      <FocusRing />
      <Icon name="download" size={18} color={ink} />
      <View className="flex-1 gap-0.5">
        <View className="flex-row items-center gap-2">
          {recommended ? (
            <View className="rounded-sm bg-fg px-1.5 py-px">
              <Text className="font-sans text-xs font-semibold text-canvas">{t('sources.recommended')}</Text>
            </View>
          ) : null}
          {titleId ? <Text className="font-sans text-sm text-muted">{release.version ? `${titleId} · v${release.version}` : titleId}</Text> : null}
        </View>
        <Text style={{color: ink}} className="w-[400px] font-sans text-sm truncate">{detail}</Text>
      </View>
      {/* A fixed slot, so the mark stays in one column whichever row carries it. */}
      <View className="w-5 items-center">
        {here ? <Icon name="check" size={14} color={colors.fg} /> : null}
      </View>
    </>
  );
}

// A feed label without its host suffix ("EUR 9.xx Base - Akirabox" → "EUR 9.xx Base").
const editionOf = label => {
  const split = label.lastIndexOf(' - ');
  return split >= 0 ? label.slice(0, split).trim() : label;
};

/**
 * The sheet the Download button opens: which console version first (a title with a PS4 and a PS5
 * edition, or two regions of one), then that version's links below it. Picking a version swaps the
 * links under it rather than opening another page, so the whole choice stays in one place. Picking a
 * link starts its download from the page it belongs to (`submit(release)`).
 */
export function DownloadSheet({title, editions, current, releases, selected, space, submit, from, onClose}) {
  const t = useT();
  // The owner can give this game its own wording for the sheet (catalog `texts`); anything it
  // does not set falls back to the app's text.
  const texts = editions.find(edition => edition.texts)?.texts || {};
  const text = (key, params) => (typeof texts[key] === 'string' ? texts[key] : t(key, params));
  const here = editions.find(edition => edition.id === current) ?? editions[0];
  const [viewing, setViewing] = useState(here.id);
  const edition = editions.find(item => item.id === viewing) ?? here;
  // The links of the version being viewed. The page's own passes the selection it already carries;
  // another version's is picked by this sheet, so its first usable source is the one marked.
  const own = edition.id === current;
  const links = own ? releases || [] : edition.releases || [];
  // One block per source: the site's name as a header, its links underneath.
  const sections = useMemo(() => providerSections(links), [links]);
  const recommended = own ? selected : preferredRelease(links);
  // Picking a link only selects it — the check mark moves and the space box recomputes; the sheet's
  // own Download button starts it.
  const [picked, setPicked] = useState(null);
  useEffect(() => { setPicked(null); }, [viewing]);
  const effective = picked ?? (own ? selected : recommended);
  const active = links[effective] ?? links[0];
  // The picked release's own numbers: its download size plus what its content takes once extracted.
  // A base set unpacks to this edition's install size; an update, backport or DLC set holds only its
  // own pkg, which installs one to one — the edition's size would report the whole game. The estimate
  // is the viewed edition's, never the page's other platform.
  const archive = Boolean(active?.parts?.length) || active?.format === 'archive-set';
  // The catalog's set size is an estimate; each volume's real size comes from its own headers, so the
  // sheet's numbers match what the queue will actually download.
  const [measured, setMeasured] = useState(null);
  useEffect(() => {
    let live = true;
    setMeasured(null);
    if (!active?.parts?.length) return undefined;
    // Every part is measured when the link is picked: the feed's total assumes every volume is
    // full-size, while the last one is often a small remainder.

    (async () => {
      // Three at a time: enough to finish a 30-part set quickly, few enough to leave the queue for
      // the page behind the sheet.
      let total = 0, whole = true;
      for (let at = 0; at < active.parts.length; at += 3) {
        const batch = active.parts.slice(at, at + 3);
        const sizes = await Promise.all(batch.map(async part => {
          const source = part.sources?.[0];
          try {
            const resolved = await sources.resolve(source, {size: true});
            if (!resolved.expectedBytes) return null;
            // Written back where the queue reads it, so the job does not fall back to the feed's
            // total (every volume counted as full size) before a single part has downloaded.
            source.sizeBytes = resolved.expectedBytes;
            return resolved.expectedBytes;
          } catch (error) { return null; }
        }));
        if (sizes.some(size => size == null)) whole = false;
        total += sizes.reduce((sum, size) => sum + (size || 0), 0);
        if (!live) return;
      }
      if (live && whole && total) {
        active.sizeBytes = total;
        setMeasured(total);
      }
    })();
    return () => { live = false; };
  }, [active]);
  const sizeBytes = measured ?? active?.sizeBytes ?? 0;
  const base = !/update|dlc|patch|backport|original/i.test(`${active?.label || ''} ${active?.filename || ''}`);
  const after = archive && base
    ? Math.round(edition.sizeBytes || (edition.sizeGb || 0) * 2 ** 30) || sizeBytes || (own ? space?.after : 0) || 0
    : sizeBytes;
  const need = sizeBytes + after;
  const short = (space?.free ?? 0) < need;
  const ps4 = edition.platform === 'ps4';
  // The picked link drives the numbers, which are the sheet's own.
  const choose = index => setPicked(index);
  // Floating on the page beside the sheet, above its dim and under its panel: out of the source box,
  // and on the side the panel does not cover.
  const {rtl} = useLocale();
  // The bundles the page lists with this upload ("Premium Edition DLC content included").
  const dlc = active?.dlc?.items?.length ? active.dlc : null;
  const dlcTitle = dlc && /^[\x20-\x7E]+$/.test(dlc.label || '') ? dlc.label : text('downloadSheet.dlcIncluded');
  const aside = space ? (
    <View className={`absolute top-40 w-[760px] gap-3 ${rtl ? 'right-8' : 'left-8'}`}>
      <View className="gap-1 rounded-xl border border-line bg-canvas/95 px-4 py-3">
        {short ? <Text className="font-sans text-sm font-semibold text-fg">{text('download.noFit')}</Text> : null}
        {short && space.advice ? <Text className="font-sans text-sm text-muted">{space.advice}</Text> : null}
        <Text className="font-sans text-sm text-fg">{text('downloadSheet.afterExtraction', {size: formatBytes(after)})}</Text>
        <Text className="font-sans text-sm text-muted">{text('downloadSheet.neededNow', {size: formatBytes(need)})}</Text>
        <Text className="font-sans text-sm text-muted">{text('downloadSheet.freeOn', {drive: space.drive, size: formatBytes(space.free ?? 0)})}</Text>
        {ps4 ? <Text className="font-sans text-sm text-muted">{text('downloadSheet.noteBase')}</Text> : null}
        {ps4 ? <Text className="font-sans text-sm text-muted">{text('downloadSheet.oneAtATime')}</Text> : null}
        <Text className="font-sans text-sm text-muted">{text('downloadSheet.noteAutoDelete')}</Text>
      </View>
      {dlc ? (
        <View className="gap-0.5 rounded-xl border border-line bg-canvas/95 px-4 py-3">
          <Text className="font-sans text-sm font-semibold text-fg">{dlcTitle}</Text>
          {dlc.items.map(item => (
            <Text key={item} className="font-sans text-sm text-muted">{`– ${item}`}</Text>
          ))}
        </View>
      ) : null}
    </View>
  ) : null;
  return (
    <SideSheet title={text('sources.title')} subtitle={title} onClose={onClose} aside={aside}
      action={<Button variant={short ? 'outline' : 'primary'} size="md" icon={short ? undefined : 'download'}
        label={short ? text('download.button.no-space') : text('download.button.idle')}
        onPress={short ? null : () => { submit(edition, effective); onClose(); }} />}>
      <View className="gap-6 p-1.5 pb-8">
        {/* A visible cue that the links sit below the fold. */}
        <View className="flex-row items-center justify-center gap-1.5">
          <Icon name="chevronDown" size={14} color={colors.muted} />
          <Text className="font-sans text-sm text-muted">{text('downloadSheet.scrollHint')}</Text>
        </View>
        <View className="gap-1">
          <Text className="mb-1 px-3 font-sans text-[13px] font-semibold text-subtle">
            {text(editions.length > 1 ? 'downloadSheet.chooseVersion' : 'downloadSheet.version')}
          </Text>
          {versionsFor(editions, here).map((item, index) => (
            <View key={item.id} autoFocus={index === 0} onPress={() => setViewing(item.id)}
              className="relative min-h-14 flex-row items-center gap-4 rounded-lg px-3 py-2 focused:bg-surface-2">
              <VersionRow edition={item} twins={editions.filter(other => other.platform === item.platform).length > 1}
                here={item.id === viewing} />
            </View>
          ))}
        </View>
        {sections.length ? (
          <View className="gap-4">
            {sections.map(({name, items}) => (
              <View key={name} className="gap-1">
                <Text className="mb-1 px-3 font-sans text-[13px] font-semibold text-subtle">{name}</Text>
                {items.map(({release, index}) => (
                  <View key={release.id} onPress={() => choose(index)}
                    className="relative min-h-14 flex-row items-center gap-3 rounded-lg px-3 py-2 focused:bg-surface-2">
                    <LinkRow release={release} recommended={index === recommended} here={index === effective}
                      titleId={edition.id} />
                  </View>
                ))}
              </View>
            ))}
          </View>
        ) : (
          <Text className="w-[440px] px-3 font-sans text-sm text-muted">
            {text(!own && !sections.length ? 'downloadSheet.loading' : 'downloadSheet.noLinks')}
          </Text>
        )}
      </View>
    </SideSheet>
  );
}
