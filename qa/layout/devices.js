// Every distinct phone viewport class the app can run in, as the CSS size the
// app actually gets: screen points minus the status bar / Dynamic Island and the
// home indicator (or Android status + gesture bars). The browser has no safe-
// area insets, so we shrink the viewport to the usable area instead.
// Phones sharing a size are listed together. Portrait only (the app is locked).
module.exports = [
  // ── iPhone ──
  { id: 'iphone-zoom-320',    w: 320, h: 548, note: 'Display Zoom on SE / 13 mini (smallest possible)' },
  { id: 'iphone-zoom-15',     w: 320, h: 625, note: 'Display Zoom on iPhone 15 / 16' },
  { id: 'iphone-se',          w: 375, h: 647, note: 'iPhone SE 2nd/3rd gen, 6s/7/8 (375×667)' },
  { id: 'iphone-mini',        w: 375, h: 728, note: 'iPhone 12/13 mini, X, XS, 11 Pro (375×812)' },
  { id: 'iphone-13',          w: 390, h: 763, note: 'iPhone 12, 13, 14, 16e (390×844)' },
  { id: 'iphone-15',          w: 393, h: 759, note: 'iPhone 14 Pro, 15, 15 Pro, 16 (393×852)' },
  { id: 'iphone-16-pro',      w: 402, h: 778, note: 'iPhone 16 Pro, 17, 17 Pro (402×874)' },
  { id: 'iphone-8-plus',      w: 414, h: 716, note: 'iPhone 6s/7/8 Plus (414×736)' },
  { id: 'iphone-11',          w: 414, h: 814, note: 'iPhone XR, 11, XS Max, 11 Pro Max (414×896)' },
  { id: 'iphone-air',         w: 420, h: 816, note: 'iPhone Air (420×912)' },
  { id: 'iphone-14-plus',     w: 428, h: 845, note: 'iPhone 12/13 Pro Max, 14 Plus (428×926)' },
  { id: 'iphone-15-pro-max',  w: 430, h: 839, note: 'iPhone 14 Pro Max, 15 Plus/Pro Max, 16 Plus (430×932)' },
  { id: 'iphone-16-pro-max',  w: 440, h: 860, note: 'iPhone 16 Pro Max, 17 Pro Max (440×956)' },
  // ── Android (ahead of the Play launch) ──
  { id: 'android-small',      w: 360, h: 592, note: 'Small Android, 360×640 (older Galaxy / budget)' },
  { id: 'android-galaxy-s',   w: 360, h: 732, note: 'Galaxy S21–S25 class (360×780)' },
  { id: 'android-galaxy-a',   w: 384, h: 806, note: 'Galaxy A / mid-range (384×854)' },
  { id: 'android-pixel',      w: 412, h: 867, note: 'Pixel 6–9, Galaxy Ultra class (412×915)' },
];
