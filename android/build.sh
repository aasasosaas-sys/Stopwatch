#!/bin/bash
# Builds the APK without Gradle.  SDK=<folder with bt/android-15 and pf/android-35>  KEY=<keystore>  PASS=<password>  ./build.sh out.apk
# The keystore is not in this repository (it is public). An update must be signed with the same key.
set -e; cd "$(dirname "$0")"; OUT=$(realpath -m "$1"); BT=$(ls -d "$SDK"/bt/*/ | head -1); JAR="$SDK/pf/android-35/android.jar"; T=$(mktemp -d)
"$BT/aapt2" compile --dir res -o $T/res.zip
"$BT/aapt2" link -o $T/a.apk -I "$JAR" --manifest AndroidManifest.xml $T/res.zip
javac -nowarn -source 11 -target 11 -classpath "$JAR" -d $T/c src/*.java
"$BT/d8" --release --min-api 26 --lib "$JAR" --output $T $(find $T/c -name '*.class')
(cd $T && zip -q -X a.apk classes.dex)
"$BT/zipalign" -f -p 4 $T/a.apk $T/b.apk
"$BT/apksigner" sign --ks "$KEY" --ks-pass env:PASS --out "$OUT" $T/b.apk
"$BT/apksigner" verify --print-certs "$OUT"; rm -r $T
