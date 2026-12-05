// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later.
import {useEffect, useRef, useState} from 'react';
import {Image, View} from '@ps5-react/core';
import {INTRO_FPS, INTRO_FRAMES} from './intro-frames.js';

/**
 * The startup clip, played once over the app. The engine has no video decoder, so the clip is a
 * baked frame sequence (scripts/video-to-jsx.mjs); the next frame replaces the last. `onDone` runs
 * after the last one, and the caller unmounts it.
 */
export function VideoIntro({onDone}) {
  const [frame, setFrame] = useState(0);
  const done = useRef(false);
  useEffect(() => {
    const started = Date.now();
    const step = 1000 / INTRO_FPS;
    let timer;
    const tick = () => {
      const index = Math.floor((Date.now() - started) / step);
      if (index >= INTRO_FRAMES.length) {
        if (!done.current) { done.current = true; onDone?.(); }
        return;
      }
      setFrame(index);
      timer = setTimeout(tick, step / 2);
    };
    tick();
    return () => clearTimeout(timer);
  }, []);
  return (
    <View className="absolute inset-0 z-50 items-center justify-center bg-canvas">
      <Image source={INTRO_FRAMES[frame]} resizeMode="contain" style={{width: '100%', height: '100%'}} />
    </View>
  );
}
