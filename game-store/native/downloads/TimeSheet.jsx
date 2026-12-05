// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {useState} from 'react';
import {FocusScope, Text, View, useIsFocused} from '@ps5-react/core';
import {useT} from '../i18n/index.js';
import {setScheduler, typedTime, useScheduler} from '../state/scheduler.js';
import {Button} from '../ui/Button.jsx';

// Digits, then the two edits. The console has no typing field, so the pad is the input.
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'delete'];
const KEY = 'h-14 w-[104px] items-center justify-center rounded-md bg-surface-2 focused:bg-accent';

function Key({label, value, onPress, small = false}) {
  const focused = useIsFocused();
  return (
    <View focusable onPress={() => onPress(value)} className={KEY}>
      <Text focused={focused} className={`font-sans ${small ? 'text-sm' : 'text-xl font-semibold'} text-fg focused:text-accent-fg`}>
        {label}
      </Text>
    </View>
  );
}

/**
 * One time of the download schedule, set with the pad and saved by Apply. `field` is 'start' or
 * 'stop'; the sheet writes the schedule itself and closes through `onClose`. Today's value shows
 * until the first digit, which starts a new entry.
 */
export function TimeSheet({field, onClose}) {
  const t = useT();
  const config = useScheduler();
  const [entry, setEntry] = useState('');
  const [error, setError] = useState('');
  const digits = entry || config[field].replace(':', '');
  const shown = entry ? `${entry.slice(0, 2).padEnd(2, '–')}:${entry.slice(2, 4).padEnd(2, '–')}` : config[field];
  const press = value => {
    setError('');
    if (value === 'clear') return setEntry('');
    if (value === 'delete') return setEntry(current => current.slice(0, -1));
    setEntry(current => (current + value).slice(0, 4));
  };
  const apply = () => {
    const value = typedTime(digits);
    if (!value) { setError(t('downloads.scheduler.invalid')); return; }
    setScheduler({[field]: value});
    onClose();
  };
  return (
    <FocusScope trap autoFocus onBack={() => { onClose(); return true; }}
      onAction={action => {
        if (action === 'r2') apply();
        else if (action === 'square') press('delete');
        return true;
      }}>
      <View className="absolute inset-0 z-50 items-center justify-center bg-canvas/95">
        <View className="w-[560px] items-center gap-4 rounded-xl border border-line bg-surface p-8">
          <Text className="font-sans text-xl font-semibold text-fg">{t(`downloads.panel.${field}`)}</Text>
          <Text style={{direction: 'ltr'}} className="font-sans text-[64px] leading-[72px] font-semibold tracking-tight text-fg">{shown}</Text>
          <View style={{direction: 'ltr'}} className="w-[328px] flex-row flex-wrap justify-center gap-2">
            {KEYS.map(value => (
              <Key key={value} value={value} onPress={press}
                label={value === 'clear' ? t('downloads.scheduler.clear')
                  : value === 'delete' ? t('downloads.scheduler.delete') : value}
                small={value === 'clear' || value === 'delete'} />
            ))}
          </View>
          <Text className="h-6 font-sans text-sm text-muted">{error || t('downloads.scheduler.hint')}</Text>
          <View className="flex-row gap-3">
            <Button label={t('downloads.scheduler.apply')} onPress={apply} />
            <Button label={t('downloads.scheduler.cancel')} variant="outline" onPress={onClose} />
          </View>
        </View>
      </View>
    </FocusScope>
  );
}
