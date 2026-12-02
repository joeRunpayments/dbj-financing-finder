#!/bin/sh
# Stamps every script, stylesheet and module link in a built copy of public/
# with a version, so a browser that has an older file cached can never mix it
# with a newer page. Also writes the version into the footer.
# Usage: sh scripts/stamp-version.sh <dir> <version>
set -eu
dir=$1
v=$2
cd "$dir"
for f in *.js; do
  sed -i.bak -E "s#(from '\./[a-z-]+\.js)'#\1?v=$v'#g" "$f"
done
for f in *.html; do
  sed -i.bak -E "s#(src=\"[a-z-]+\.js)\"#\1?v=$v\"#g; s#(href=\"styles\.css)\"#\1?v=$v\"#g; s#<code class=\"build\">dev</code>#<code class=\"build\">$v</code>#" "$f"
done
sed -i.bak -E "s#^const VERSION = 'dev';#const VERSION = '$v';#" sw.js
rm -f *.bak
# Fail the deploy if anything was left unstamped.
if grep -nE "from '\./[a-z-]+\.js'|src=\"[a-z-]+\.js\"|href=\"styles\.css\"" *.js *.html; then
  echo "Unstamped links above." >&2
  exit 1
fi
grep -q "<code class=\"build\">$v</code>" index.html
grep -q "^const VERSION = '$v';" sw.js
echo "Stamped $dir with $v"
