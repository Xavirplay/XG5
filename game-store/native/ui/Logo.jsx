// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {View, Text} from '@ps5-react/core';
import {colors} from './colors.js';

export function Logo({color = colors.fg}) {
  return (
    <View className="flex-row items-center gap-2">
      <Text style={{color}} className="font-sans text-[19px] font-semibold tracking-[-0.57px]">XG5</Text>
    </View>
  );
}
