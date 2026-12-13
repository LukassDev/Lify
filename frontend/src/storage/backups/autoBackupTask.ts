import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';

const LEGACY_TASK = 'lify-auto-backup';

// Keep the old task defined until existing installations unregister it.
TaskManager.defineTask(LEGACY_TASK, async () => BackgroundTask.BackgroundTaskResult.Success);

export async function disableLegacyAutoBackup(): Promise<void> {
  if (await TaskManager.isTaskRegisteredAsync(LEGACY_TASK)) {
    await BackgroundTask.unregisterTaskAsync(LEGACY_TASK);
  }
}
