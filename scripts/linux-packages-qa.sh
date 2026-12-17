#!/usr/bin/env bash
# Stage the native Linux packages and exercise their actual entry points.
# Use only in the release job on an ephemeral hosted runner.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted && "${RUNNER_OS:-}" == Linux ]]
[[ "${TAG}" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-beta\.[1-9][0-9]*)?$ ]]
version=${TAG#v}
stage="$PWD/dist-linux"
mkdir "$stage"
shopt -s nullglob
debs=(target/release/bundle/deb/*.deb)
apps=(target/release/bundle/appimage/*.AppImage)
[[ "${#debs[@]}" -eq 1 && "${#apps[@]}" -eq 1 ]]
deb="$stage/portable-calculator-tool-${TAG}-linux-amd64.deb"
image="$stage/portable-calculator-tool-${TAG}-linux-x86_64.AppImage"
cp "${apps[0]}" "$image"
chmod +x "$image"
debian_version=${version/-beta./~beta.}
if [[ "$debian_version" != "$version" ]]; then
  # Debian sorts '~' before the final version. A hyphen would instead
  # turn the beta suffix into a Debian revision newer than the final.
  unpacked="$RUNNER_TEMP/pct-control"
  dpkg-deb --raw-extract "${debs[0]}" "$unpacked"
  sed -i "s/^Version: .*/Version: $debian_version/" "$unpacked/DEBIAN/control"
  dpkg-deb --root-owner-group --build "$unpacked" "$deb"
  dpkg --compare-versions "$debian_version" lt "${version%%-beta.*}"
  next="${version%%-beta.*}~beta.$((${version##*.} + 1))"
  dpkg --compare-versions "$debian_version" lt "$next"
else
  cp "${debs[0]}" "$deb"
fi
[[ "$(dpkg-deb -f "$deb" Version)" == "$debian_version" ]]
[[ "$(dpkg-deb -f "$deb" Architecture)" == amd64 ]]
package="$(dpkg-deb -f "$deb" Package)"
echo "Testing $package $debian_version"
sudo apt-get install -y --no-install-recommends "$deb"
[[ "$(dpkg-query -W -f='${Version}' "$package")" == "$debian_version" ]]
smoke() {
  local log="$RUNNER_TEMP/pct-$1.txt"
  shift
  WEBKIT_DISABLE_COMPOSITING_MODE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 \
    xvfb-run --auto-servernum --server-args="-screen 0 1280x800x24" \
    "$@" --smoke-test | tee "$log"
  grep -Fq "SMOKE_TEST_OK" "$log"
  grep -Fq "app=$version " "$log"
}
smoke deb /usr/bin/portable-calculator-tool
sudo apt-get remove -y "$package"
# Run the AppImage entry point even on hosted machines without FUSE.
smoke appimage "$image" --appimage-extract-and-run
ls -lh "$stage"
