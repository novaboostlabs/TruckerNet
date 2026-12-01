// App-wide Text / TextInput with a ceiling on iOS/Android text-size scaling.
//
// React Native scales every string by the system Text Size setting with no
// upper bound. On an iPhone 13/15 set to a larger size, the numbers-forward
// layouts (32–56 pt mono heroes, two-column stat rows) blew past the screen
// edge and wrapped or clipped — a big part of "it looks different on
// different phones". 1.3× still honours the standard Larger Text steps
// (17 pt body → ~22 pt) but stops the accessibility sizes (2–3×) from
// breaking fixed rows. Never disable scaling outright: App Review and
// low-vision drivers both expect it.
//
// React 19 ignores defaultProps on function components (and RN's Text /
// TextInput are function components), so a wrapper is the only reliable way to
// set the default. Import Text / TextInput from here, not from 'react-native'.
import React from 'react';
import { Platform, Text as RNText, TextInput as RNTextInput } from 'react-native';

/** Default ceiling for body copy and labels. */
export const MAX_FONT_SCALE = 1.3;
/** Inputs and big hero numbers sit in fixed-width rows — keep them tighter. */
export const MAX_INPUT_FONT_SCALE = 1.2;

type TextProps = React.ComponentProps<typeof RNText>;
type TextInputProps = React.ComponentProps<typeof RNTextInput>;

// adjustsFontSizeToFit shrinks text to fit on iOS/Android but react-native-web
// doesn't implement it, so in a browser such text shows "…" instead. Mark it
// (web only) so the layout sweep (qa/layout) knows that truncation is web-only.
const WEB_FIT_MARK = Platform.OS === 'web' ? { dataSet: { fit: '1' } } : null;

export const Text = ((props: TextProps) => (
  <RNText
    maxFontSizeMultiplier={MAX_FONT_SCALE}
    {...(props.adjustsFontSizeToFit ? WEB_FIT_MARK : null)}
    {...props}
  />
)) as unknown as typeof RNText;

// Static members (TextInput.State …) stay reachable through the wrapper.
export const TextInput = Object.assign(
  (props: TextInputProps) => <RNTextInput maxFontSizeMultiplier={MAX_INPUT_FONT_SCALE} {...props} />,
  RNTextInput,
) as unknown as typeof RNTextInput;

// Same names as types, so `useRef<TextInput>(null)` keeps working.
export type Text = RNText;
export type TextInput = RNTextInput;
