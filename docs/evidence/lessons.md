# Lessons log

Reread at the start of every task. Add an entry whenever a review or
evidence capture turns up something wrong.

| Date | Task | What went wrong / what we learned | Rule from now on |
| --- | --- | --- | --- |
| 2026-10-27 | T00 | The `temurin` cask needs sudo (a pkg installer), so it can't install unattended. | Use the `openjdk@21` formula; `JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home`. |
| 2026-10-27 | T00 | Android Studio's bundled JBR is Java 25, which is too new for safe Gradle builds. | Always build Android with Java 21 (above), never the Studio JBR. |
| 2026-10-27 | T00 | `adb` isn't on PATH. | Use `~/Library/Android/sdk/platform-tools/adb`, or add it to PATH in the scripts. |
| 2026-10-27 | Spec | The first Teemo sketch (code-drawn SVG) was rejected as low quality. | Character art is drawn by the founder and animated in Rive; never ship code-drawn mascot art. |
