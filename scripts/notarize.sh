#!/usr/bin/env bash
# Notarizes dist/Quilt.app, built and signed with a Developer ID by apps/mac/build.sh (QUILT_SIGN_IDENTITY set), staples
# the ticket, then packs it as a disk image with a link to Applications beside it (the usual drag), signs and notarizes
# the image as a file of its own and staples that too, so a downloaded copy opens with no right-click. Needs the notary
# credentials stored once in the keychain under a profile name:
#   xcrun notarytool store-credentials quilt --key <AuthKey.p8> --key-id <KEY_ID> --issuer <ISSUER_ID>
# (an App Store Connect API key with the Developer role), or with --apple-id, --team-id and an app-specific password.
#   QUILT_NOTARY_PROFILE=quilt bash scripts/notarize.sh      -> dist/Quilt.app stapled, dist/Quilt.dmg for the release
# or, with no profile in reach, the key itself:
#   QUILT_NOTARY_KEY=<AuthKey.p8> QUILT_NOTARY_KEY_ID=… QUILT_NOTARY_ISSUER=… bash scripts/notarize.sh
set -euo pipefail

# Stapling asks Apple's ticket service, which drops a connection now and then right after a notarization it has
# accepted (the release of 3 November 2026 lost one that way); it is asked again, a few times, before the build is
# given up.
staple() {
  for try in 1 2 3 4; do
    xcrun stapler staple "$1" && return 0
    echo "staple of $1 failed on try $try; asking again in 30 seconds" >&2
    sleep 30
  done
  return 1
}

# A submission waits on Apple's notary service, and notarytool itself sets no limit to the wait: the release of
# 1 December 2026 stood two and a half hours at the image's submission, at the connection made before the upload,
# until the job was stopped by hand. So a submission is given ten minutes, where one that goes through takes about
# one, and a submission stopped there is made again, three times in all, before the build is given up. The alarm is
# set on notarytool's own process, which ends by it with status 142. A submission that failed in any other way has
# notarytool's own answer and is not made again, and where the service did not accept one the build fails, there or
# at the staple after it.
notarytool="$(xcrun --find notarytool)"
submit() {
  local status try
  for try in 1 2 3; do
    status=0
    perl -e 'alarm shift; exec @ARGV' 600 "$notarytool" submit "$1" "${creds[@]}" --wait || status=$?
    if [ "$status" -eq 0 ]; then return 0; fi
    if [ "$status" -ne 142 ]; then return "$status"; fi
    echo "the submission of $1 had no answer in ten minutes on try $try of 3, and was stopped" >&2
    if [ "$try" -lt 3 ]; then sleep 30; fi
  done
  return 1
}

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
app="$root/dist/Quilt.app"
zip="$root/dist/Quilt.app.zip"
profile="${QUILT_NOTARY_PROFILE:-quilt}"
# The credentials: the API key itself, when QUILT_NOTARY_KEY names the .p8 file and QUILT_NOTARY_KEY_ID and
# QUILT_NOTARY_ISSUER its ids (a shell with no unlocked keychain, as a job or an agent runs in), else the profile.
if [ -n "${QUILT_NOTARY_KEY:-}" ]; then
  creds=(--key "$QUILT_NOTARY_KEY" --key-id "${QUILT_NOTARY_KEY_ID:?QUILT_NOTARY_KEY_ID is the key id}" --issuer "${QUILT_NOTARY_ISSUER:?QUILT_NOTARY_ISSUER is the issuer id}")
  with="the API key named in QUILT_NOTARY_KEY"
else
  creds=(--keychain-profile "$profile")
  with="the keychain profile $profile"
fi

if [ ! -d "$app" ]; then
  echo "dist/Quilt.app is not built. Run bash apps/mac/build.sh with QUILT_SIGN_IDENTITY set first." >&2
  exit 1
fi
if ! codesign --verify --strict --deep "$app" 2>/dev/null; then
  echo "dist/Quilt.app is not signed, or not as a whole. Build it with QUILT_SIGN_IDENTITY set." >&2
  exit 1
fi
if codesign -dv "$app" 2>&1 | grep -q "Signature=adhoc"; then
  echo "dist/Quilt.app is signed ad hoc; notarization needs a Developer ID. Build it with QUILT_SIGN_IDENTITY set." >&2
  exit 1
fi

if xcrun stapler validate "$app" >/dev/null 2>&1; then
  echo "$app carries a ticket already; the app is not submitted again"
else
  rm -f "$zip"
  ditto -c -k --keepParent "$app" "$zip"
  echo "Submitting $zip under $with"
  submit "$zip"
  staple "$app"
  rm -f "$zip"
fi
spctl --assess --type execute -vv "$app"

# The disk image: the stapled app and a link to Applications, signed with the same identity, notarized as a file of
# its own, stapled.
dmg="$root/dist/Quilt.dmg"
stage="$root/dist/dmg-stage"
identity="$(codesign -dvv "$app" 2>&1 | sed -n 's/^Authority=\(Developer ID Application: .*\)$/\1/p' | head -1)"
rm -rf "$stage" "$dmg"
mkdir -p "$stage"
cp -R "$app" "$stage/Quilt.app"
ln -s /Applications "$stage/Applications"
hdiutil create -volname Quilt -srcfolder "$stage" -ov -format UDZO -quiet "$dmg"
rm -rf "$stage"
codesign --force --timestamp --sign "$identity" "$dmg"
echo "Submitting $dmg under $with"
submit "$dmg"
staple "$dmg"
spctl --assess --type open --context context:primary-signature -vv "$dmg"
echo "Notarized and stapled: $app and $dmg; the image is the file to attach to the release"
