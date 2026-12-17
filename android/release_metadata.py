"""Print the update.json payload for the signed release APK."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import xml.etree.ElementTree as ET


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apk", type=Path)
    args = parser.parse_args()
    android = "{http://schemas.android.com/apk/res/android}"
    manifest = ET.parse(Path(__file__).with_name("StudioManifest.xml")).getroot()
    name = manifest.attrib[android + "versionName"]
    code = int(manifest.attrib[android + "versionCode"])
    if not re.fullmatch(r"[0-9]{1,5}(\.[0-9]{1,5}){2}", name) or code <= 0:
        parser.error("invalid release version in StudioManifest.xml")
    with args.apk.open("rb") as apk:
        digest = hashlib.file_digest(apk, "sha256").hexdigest()
        size = apk.tell()
    if not 0 < size <= 128 * 1024 * 1024:
        parser.error("APK size is outside the updater's supported range")
    print(json.dumps(dict(versionName=name, versionCode=code, size=size, sha256=digest), indent=2))


if __name__ == "__main__":
    main()
