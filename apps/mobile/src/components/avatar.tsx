import { Image, type ImageSource } from "expo-image";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { initials } from "@nbss/shared/identity";

import { useDpSource } from "@/lib/dp";

import { color, radius } from "@/theme/tokens";

import { PhotoViewer } from "./photo-viewer";
import { Text } from "./text";

/**
 * The initials avatar, matching the console's. `initials` comes from the shared package,
 * so "Diyan Brahma" is "DB" in the browser and "DB" on a phone. With `id`, the person's
 * live profile photo (lib/dp.tsx) is shown when they have one; otherwise `uri` (a
 * Google account's photo), if given; the initials stay underneath while either loads.
 */
export function Avatar({
  name,
  size = 36,
  uri,
  id,
  ring,
  zoom,
}: {
  name: string;
  size?: number;
  uri?: string | null;
  id?: string | null;
  ring?: string;
  /** A tap shows the photo full size (when there is one), as on the website; `sub` goes under the name. */
  zoom?: boolean | { sub?: string | null };
}) {
  const dp = useDpSource(id);
  const source = dp ?? (uri ? { uri } : null);
  const [viewing, setViewing] = useState(false);
  if (zoom && source) {
    return (
      <>
        <Pressable accessibilityRole="button" accessibilityLabel={`${name}: view photo`} onPress={() => setViewing(true)} style={({ pressed }) => pressed && styles.pressed}>
          <AvatarFace name={name} size={size} source={source} ring={ring} />
        </Pressable>
        <PhotoViewer source={source} name={name} sub={typeof zoom === "object" ? zoom.sub : null} visible={viewing} onClose={() => setViewing(false)} />
      </>
    );
  }
  return <AvatarFace name={name} size={size} source={source} ring={ring} />;
}

function AvatarFace({ name, size, source, ring }: { name: string; size: number; source: ImageSource | null; ring?: string }) {
  // The initials are always drawn; a photo, when there is one, covers them once it has
  // loaded. A photo that never loads (no signal, or Google refusing too many requests
  // for one) leaves the initials showing rather than an empty grey circle.
  return (
    <View
      style={[styles.avatar, { width: size, height: size, borderRadius: radius.full }, source ? styles.clip : null, ring ? { borderWidth: 2, borderColor: ring } : null]}
      accessible
      accessibilityLabel={name}
    >
      <Text weight="semibold" tone="muted" style={{ fontSize: Math.round(size * 0.34), lineHeight: Math.round(size * 0.42) }}>
        {initials(name)}
      </Text>
      {source ? <Image source={source} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="disk" transition={150} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.75 },
  clip: { overflow: "hidden" },
  avatar: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: color.muted,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.border,
  },
});
