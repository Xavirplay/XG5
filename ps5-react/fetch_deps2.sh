#!/bin/bash
# Fetch remaining deps the sandbox can't reach.
set -e
cd "$(dirname "$0")"
D=.deps
mkdir -p $D/notoFonts

get() { # get <url> <out> <sha>
  if [ -f "$2" ]; then echo "cached $2"; return 0; fi
  curl -sL --retry 3 -o "$2" "$1"
  echo "$(sha256sum "$2" | cut -d' ' -f1)  $2" | sha256sum -c - || { echo "BAD SHA $2"; rm -f "$2"; return 1; }
}

get "https://github.com/ps5-payload-dev/pacbrew-repo/releases/download/v0.40.2/ps5-payload-dev.tar.gz" "$D/ps5-payload-dev.tar.gz" a85f65de418a8e6a898c6c3e3c870d50fff7618a200e4dd59ea9692af6ecec4d
get "https://github.com/harfbuzz/harfbuzz/releases/download/14.6.0/harfbuzz-14.6.0.tar.xz" "$D/harfbuzz-14.6.0.tar.xz" d07a007327277708a2a73ae437887cdbaf282937f6d03ca5467723e9099af586
get "https://github.com/Tehreer/SheenBidi/archive/refs/tags/v3.0.0.tar.gz" "$D/SheenBidi-3.0.0.tar.gz" 86c56014034739ba39a24c23eb00323b0bf6f737354f665786015fca842af786
get "https://raw.githubusercontent.com/notofonts/noto-cjk/f8d157532fbfaeda587e826d4cd5b21a49186f7c/Sans/SubsetOTF/SC/NotoSansSC-Regular.otf" "$D/notoFonts/NotoSansSC-Regular.otf" faa6c9df652116dde789d351359f3d7e5d2285a2b2a1f04a2d7244df706d5ea9
get "https://raw.githubusercontent.com/notofonts/noto-cjk/f8d157532fbfaeda587e826d4cd5b21a49186f7c/Sans/SubsetOTF/JP/NotoSansJP-Regular.otf" "$D/notoFonts/NotoSansJP-Regular.otf" dff723ba59d57d136764a04b9b2d03205544f7cd785a711442d6d2d085ac5073
get "https://raw.githubusercontent.com/notofonts/notofonts.github.io/47acfd3806a2b2c7f2b8a7cc95030ead55d03c21/fonts/NotoSansDevanagari/unhinted/ttf/NotoSansDevanagari-Regular.ttf" "$D/notoFonts/NotoSansDevanagari-Regular.ttf" 9c7d935139ea6a1e6ad9dbac4f6d27ece1e04bca8123c8888d00a0f9df4724cd
get "https://raw.githubusercontent.com/notofonts/notofonts.github.io/47acfd3806a2b2c7f2b8a7cc95030ead55d03c21/fonts/NotoSansBengali/unhinted/ttf/NotoSansBengali-Regular.ttf" "$D/notoFonts/NotoSansBengali-Regular.ttf" 5dceda02816fece18ea6796f474f5d3170f1d862f21b1e809cdc94b1caa4b6ec
get "https://raw.githubusercontent.com/notofonts/notofonts.github.io/47acfd3806a2b2c7f2b8a7cc95030ead55d03c21/fonts/NotoSansArabic/unhinted/ttf/NotoSansArabic-Regular.ttf" "$D/notoFonts/NotoSansArabic-Regular.ttf" bd86ca02f087d7f3c3788ba458fb6b73744c7639ed276b8d870dba6def6c40d0
echo "ALL OK"
</content>
</invoke>
