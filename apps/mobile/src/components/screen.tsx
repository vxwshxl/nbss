import { useEffect, useRef, useState } from "react";
import { Keyboard, Platform, ScrollView, StyleSheet, TextInput, View, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance, type ViewProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useLayout } from "@/hooks/use-breakpoint";
import { color, space } from "@/theme/tokens";

import { AppBackground } from "./app-background";

/**
 * The page frame, and where responsiveness actually lives.
 *
 * Content is centred inside a maximum width rather than stretched edge to edge. On a
 * phone the cap is the screen, so nothing changes; on a tablet it stops a Panel becoming
 * 1000 points wide, which is the single thing that makes an app look like a phone app
 * someone dragged onto a bigger screen. The console caps its own content for the same
 * reason.
 *
 * Insets are applied here rather than by a SafeAreaView per screen, because the bottom
 * one has to be handled differently inside a tab bar than over it — and a screen that
 * gets that wrong puts its primary button under the home indicator, which on a check-in
 * screen means a guard who cannot check in.
 */
export function Screen({
  children,
  scroll = true,
  padded = true,
  topInset = true,
  bottomInset = true,
  refreshControl,
  style,
  contentStyle,
  stickyHeaderIndices,
  ...rest
}: ViewProps & {
  /**
   * Pin children at these indices to the top as they scroll under (React Native's
   * stickyHeaderIndices). When set, `children` must be a flat array and the frame
   * padding moves onto the scroll content so the sticky items reach the top edge.
   */
  stickyHeaderIndices?: number[];
  scroll?: boolean;
  padded?: boolean;
  /**
   * Reserve the status-bar inset.
   *
   * On by default, and this is the bug it fixes: the tab screens are declared
   * `headerShown: false`, so nothing above them was reserving that space and the first
   * line of every screen rendered underneath the clock and the battery icon. A navigation
   * header does reserve it, so a screen pushed onto a Stack that has one passes `false`.
   */
  topInset?: boolean;
  /** Off for a screen inside the tab bar, which already reserves the bottom inset. */
  bottomInset?: boolean;
  refreshControl?: React.ComponentProps<typeof ScrollView>["refreshControl"];
  contentStyle?: ViewProps["style"];
}) {
  const insets = useSafeAreaInsets();
  const { gutter, contentMaxWidth } = useLayout();
  const { ref: scrollRef, room: keyboardRoom, onScroll: trackScroll } = useKeyboardLift(scroll);

  // With sticky children the status-bar inset is a margin on the scroll view rather than
  // padding inside it, so a pinned child stops below the clock, not under it.
  const insetAsMargin = !!stickyHeaderIndices && scroll && topInset;
  const frame = {
    width: "100%" as const,
    maxWidth: contentMaxWidth,
    alignSelf: "center" as const,
    paddingHorizontal: padded ? gutter : 0,
    paddingTop: (padded ? gutter : 0) + (topInset && !insetAsMargin ? insets.top : 0),
    // The console ends a page with `space-y-6` worth of air; a phone needs more, because
    // the last card would otherwise sit flush against the tab bar with nothing under it.
    paddingBottom: (padded ? space[10] : 0) + (bottomInset ? insets.bottom : 0),
  };

  if (!scroll) {
    return (
      <AppBackground>
        <View style={[styles.fill, style]} {...rest}>
          <View style={[frame, styles.fill, contentStyle]}>{children}</View>
        </View>
      </AppBackground>
    );
  }

  return (
    <AppBackground>
      <ScrollView
        ref={scrollRef}
        style={[styles.fill, insetAsMargin ? { marginTop: insets.top } : null]}
        // When sticky, the frame padding and the content gap move onto the scroll content,
        // so each child (a sticky one included) reaches the top edge directly.
        contentContainerStyle={[styles.scrollContent, stickyHeaderIndices ? [frame, contentStyle] : null, keyboardRoom ? { paddingBottom: keyboardRoom } : null]}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        // iOS insets the scroll view by the keyboard natively; Android gets the same room from `keyboardRoom`.
        automaticallyAdjustKeyboardInsets
        onScroll={trackScroll}
        scrollEventThrottle={32}
        showsVerticalScrollIndicator={false}
        refreshControl={refreshControl}
        stickyHeaderIndices={stickyHeaderIndices}
        {...rest}
      >
        {stickyHeaderIndices ? children : <View style={[frame, contentStyle]}>{children}</View>}
      </ScrollView>
    </AppBackground>
  );
}

/**
 * Space kept between the focused field and the top of the keyboard: room for the
 * button row that usually follows a field (Cancel / Send under the note on Me), so it
 * can be pressed without closing the keyboard first.
 */
const KEYBOARD_GAP = 96;

/**
 * Keeps the field being typed in above the keyboard, on every scrolling screen.
 *
 * Nothing did before: the app draws edge to edge, so Android no longer shrinks the
 * window when the keyboard opens, and a ScrollView on iOS ignores the keyboard unless
 * told. A field low on a page (the note under "Pin my location" on Me) opened under the
 * keyboard. When the keyboard is up this measures the focused field and, if the
 * keyboard covers it, scrolls it up into view; on Android it also adds the keyboard's
 * height under the content so there is room to scroll that far.
 */
function useKeyboardLift(enabled: boolean) {
  const ref = useRef<ScrollViewInstance>(null);
  const offset = useRef(0);
  const [room, setRoom] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let frame: ReturnType<typeof setTimeout> | null = null;
    const show = Keyboard.addListener("keyboardDidShow", (e) => {
      if (Platform.OS === "android") setRoom(e.endCoordinates.height);
      // After the room above is laid out (and iOS has set its inset).
      frame = setTimeout(() => {
        const input = TextInput.State.currentlyFocusedInput();
        if (!input) return;
        input.measureInWindow((_x, y, _w, h) => {
          const over = y + h + KEYBOARD_GAP - e.endCoordinates.screenY;
          if (over > 0) ref.current?.scrollTo({ y: offset.current + over, animated: true });
        });
      }, 60);
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => setRoom(0));
    return () => {
      if (frame) clearTimeout(frame);
      show.remove();
      hide.remove();
    };
  }, [enabled]);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = e.nativeEvent.contentOffset.y;
  };

  return { ref, room, onScroll };
}

/**
 * A responsive grid, for a row of StatCards.
 *
 * Wraps rather than using a FlatList with `numColumns`: the number of columns changes on
 * rotation, and FlatList needs a `key` change to re-lay-out when `numColumns` does, which
 * is a remount and a visible flash. Flex wrapping just reflows.
 */
export function CardGrid({
  columns,
  children,
  style,
  ...rest
}: ViewProps & { columns: number }) {
  const items = Array.isArray(children) ? children : [children];

  return (
    <View style={[styles.grid, style]} {...rest}>
      {items.filter(Boolean).map((child, i) => (
        <View
          key={i}
          style={{
            // Gap is accounted for in the basis so the last card in a row does not wrap
            // on its own at fractional widths.
            flexBasis: `${100 / columns}%`,
            maxWidth: `${100 / columns}%`,
            padding: space[1.5],
          }}
        >
          {child}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  scrollContent: { flexGrow: 1 },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    // Negative inset cancels the per-item padding above, so the grid's outer edge lines
    // up with the Panels above and below it.
    margin: -space[1.5],
  },
});

export { color };
