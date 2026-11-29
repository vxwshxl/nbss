import { Suspense, lazy } from "react";
import { Modal, StyleSheet, View } from "react-native";

import { useDpGate } from "@/lib/dp";

/**
 * The profile-photo camera, over every screen, whenever the gate opens it: on the first
 * launch without a photo, at a check-in or check-out still waiting for one, or from Me.
 *
 * The camera screen is loaded only here and only when it is wanted, and never on a
 * build without the camera: expo-camera fails as it loads where its native half is
 * missing, which would take the whole app with it.
 */
const Camera = lazy(() => import("./profile-photo-camera"));

export function ProfilePhotoHost() {
  const { supported, open, reason, closeCapture, saved } = useDpGate();
  if (!supported) return null;
  return (
    <Modal visible={open} animationType="slide" presentationStyle="fullScreen" statusBarTranslucent navigationBarTranslucent onRequestClose={closeCapture}>
      {open ? (
        <Suspense fallback={<View style={styles.dark} />}>
          <Camera reason={reason} onClose={closeCapture} onSaved={saved} />
        </Suspense>
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({ dark: { flex: 1, backgroundColor: "#060a14" } });
