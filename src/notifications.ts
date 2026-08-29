import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: false,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

const BACKUP_CHANNEL_ID = "backup-status";

/** Requests the permission required to show a local backup-complete alert. */
export const ensureBackupNotificationsEnabled = async (): Promise<boolean> => {
  if (Platform.OS === "web") return false;

  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync(BACKUP_CHANNEL_ID, {
      name: "Backup status",
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }

  const existing = await Notifications.getPermissionsAsync();
  if (existing.granted) return true;

  const requested = await Notifications.requestPermissionsAsync();
  return requested.granted;
};

export const notifyBackupComplete = async (fileName: string): Promise<void> => {
  if (Platform.OS === "web") return;

  await Notifications.scheduleNotificationAsync({
    content: {
      title: "Backup generated",
      body: `Saved as ${fileName}.`,
      ...(Platform.OS === "android" ? { channelId: BACKUP_CHANNEL_ID } : {}),
    },
    trigger: null,
  });
};
