# Todo

## Phone updates from GitHub

Push to GitHub, let GitHub Actions build a signed APK, publish it with Firebase App Distribution, and have the Kotlin app offer the update.

- GitHub Actions builds the release APK and uploads it with the Firebase CLI, the App Distribution Gradle plugin, or fastlane. APK, not an app bundle, so the phone can install it directly.
- Add the App Distribution Android SDK to that distributed build only, and call `updateIfNewReleaseAvailable()` when the app resumes.
- Invite this Google account as a tester. The first launch asks for that sign-in; later launches can show the update dialog.
- Each upload needs a higher `versionCode` and the same signing key as the installed app.
- The in-app check runs when the app is open. Firebase’s email is the alert that arrives while it is closed. Installing the APK still goes through Android’s installer, including the one-time “install unknown apps” permission.
- Releases stay available for 150 days.

Play internal testing is the alternative if the install should go through the Play Store instead.
