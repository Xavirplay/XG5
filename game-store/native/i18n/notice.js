// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.

// The notice the store shows before it opens. It is written in both languages whatever the app's
// own language is: it names the project, so it must read the same for everyone.
// Every string is an array of lines: a Text node holds at most 255 bytes of UTF-8 (dropping the
// rest without an ellipsis) and never wraps, so a long line runs past the popup instead of
// breaking. Each line is short enough to render inside the box.
export const NOTICE = {
  warning: {
    en: [
      'Warning: XG5 is an unofficial project and is not affiliated with Sony.',
      'This project is based on the Overdrive store. It is designed for Iranian users only,',
      'with local servers and easier downloads.',
      'You are responsible for what you download.',
    ],
    fa: [
      'هشدار: XG5 یک پروژه شخصی و غیررسمی است و وابسته به Sony نیست.',
      'این لانچر بر اساس و با کمک پروژه Overdrive ساخته شده.',
      'این فروشگاه برای کاربران ایرانی با لینک‌های داخلی برای راحتی و سرعت بهتر طراحی شده.',
      'با معرفی این پروژه از ما حمایت کنید. مسئولیت آنچه دانلود می‌کنید بر عهده خودتان است.',
    ],
  },
  body: {
    en: [],
    fa: [],
  },
  link: 'github.com/Xavirplay/XG5',
  linkFa: 'لینک گیت هاب پروژه',
};
