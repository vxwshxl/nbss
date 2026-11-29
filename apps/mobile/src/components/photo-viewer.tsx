import { Image, type ImageSource } from "expo-image";
import { X } from "lucide-react-native";
import { Modal, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { color, radius, space } from "@/theme/tokens";

import { Button } from "./button";
import { Text } from "./text";

/**
 * A profile photo at full size, over everything, as the website's photo viewer: the
 * photo, whose it is, and a way out (a tap anywhere, the cross, or Back). `action`
 * adds one button under it (Me: "Change photo").
 */
export function PhotoViewer({
  source,
  name,
  sub,
  visible,
  onClose,
  action,
}: {
  source: ImageSource | null;
  name: string;
  sub?: string | null;
  visible: boolean;
  onClose: () => void;
  action?: { label: string; icon?: React.ComponentProps<typeof Button>["icon"]; onPress: () => void };
}) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const side = Math.min(width - space[6] * 2, height * 0.6, 480);
  return (
    <Modal visible={visible && !!source} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Pressable accessibilityRole="button" accessibilityLabel="Close the photo" onPress={onClose} style={[styles.backdrop, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={10} onPress={onClose} style={[styles.close, { top: insets.top + space[3] }]}>
          <X size={22} color="#ffffff" strokeWidth={2.2} />
        </Pressable>
        {source ? (
          <Image source={larger(source)} style={[styles.photo, { width: side, height: side }]} contentFit="cover" cachePolicy="disk" transition={150} accessibilityLabel={`${name}'s photo`} />
        ) : null}
        <View style={styles.caption}>
          <Text variant="title" weight="semibold" tone="inherit" style={styles.white} numberOfLines={2}>
            {name}
          </Text>
          {sub ? (
            <Text variant="label" tone="inherit" style={styles.soft} numberOfLines={1}>
              {sub}
            </Text>
          ) : null}
        </View>
        {action ? (
          <View style={{ width: side }}>
            <Button
              label={action.label}
              icon={action.icon}
              fullWidth
              onPress={() => {
                onClose();
                // After this one has faded: iOS will not raise the camera (or a dialog) over a closing modal.
                setTimeout(action.onPress, 350);
              }}
            />
          </View>
        ) : null}
      </Pressable>
    </Modal>
  );
}

/** A Google photo is asked for at full size; the avatar asked for a small one. */
function larger(source: ImageSource): ImageSource {
  const uri = source.uri;
  if (!uri || !uri.includes("googleusercontent.com")) return source;
  return { ...source, uri: uri.replace(/=s\d+(-c)?$/, "=s800-c") };
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, alignItems: "center", justifyContent: "center", gap: space[4], backgroundColor: "rgba(6,10,20,0.92)" },
  close: { position: "absolute", right: space[4], width: 40, height: 40, borderRadius: radius.full, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.14)" },
  photo: { borderRadius: radius.xl, backgroundColor: color.muted },
  caption: { alignItems: "center", gap: 2, paddingHorizontal: space[6] },
  white: { color: "#ffffff", textAlign: "center" },
  soft: { color: "rgba(255,255,255,0.7)" },
});
