#!/bin/bash
set -e
cd "$(dirname "$0")"
xcrun --sdk iphoneos swiftc -parse-as-library -O -target arm64-apple-ios13.0 App.swift -o GugukGame
rm -rf Payload && mkdir -p Payload/GugukGame.app
cp GugukGame Info.plist Payload/GugukGame.app/ && cp -R www Payload/GugukGame.app/www
mv Payload/GugukGame.app/Info.plist Payload/GugukGame.app/Info.plist
zip -qr GugukGame.ipa Payload && echo "Built GugukGame.ipa (unsigned)"
