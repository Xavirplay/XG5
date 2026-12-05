// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later.
import {FocusScope, Text, View} from '@ps5-react/core';
import {useT} from '../i18n/index.js';
import {Button} from '../ui/Button.jsx';

/** A plain question with Continue and Cancel, in the sheet's modal shape. */
export function ConfirmDialog({title, detail, submit, onClose}) {
  const t = useT();
  const done = () => { submit(); onClose(); };
  return (
    <FocusScope trap autoFocus onBack={() => { onClose(); return true; }}>
      <View className="absolute inset-0 z-50 items-center justify-center bg-canvas/95">
        <View className="w-[820px] gap-6 rounded-xl border border-line bg-surface p-8">
          <Text className="font-sans text-2xl text-fg">{title}</Text>
          <Text className="w-[700px] font-sans text-base text-muted line-clamp-5">{detail}</Text>
          <View className="flex-row gap-3">
            <Button variant="primary" size="lg" label={t('download.continueAnyway')} autoFocus onPress={done} />
            <Button variant="outline" size="lg" label={t('urlDialog.cancel')} onPress={onClose} />
          </View>
        </View>
      </View>
    </FocusScope>
  );
}
