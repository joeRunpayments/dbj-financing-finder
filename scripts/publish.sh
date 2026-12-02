#!/bin/sh
# Publishes this repo to GitHub as joeRunpayments/dbj-financing-finder with a
# live GitHub Pages demo. Run by the repo owner with their own `gh` login.
# First run creates the repo and turns on Pages; later runs just push.
# Prompts: none (uses your existing `gh` login).
set -eu
cd "$(dirname "$0")/.."
REPO=joeRunpayments/dbj-financing-finder

who=$(gh api user --jq .login)
[ "$who" = "joeRunpayments" ] || { echo "gh is logged in as $who, expected joeRunpayments. Stopping."; exit 1; }

if ! gh repo view "$REPO" >/dev/null 2>&1; then
  gh repo create "$REPO" --public \
    --description "Financing Finder: plain questions in, the right DBJ programme, lender and documents out. Tech Beach prototype."
  gh api -X POST "repos/$REPO/pages" -f build_type=workflow >/dev/null
  echo "Created $REPO and turned on Pages."
fi

git remote get-url origin >/dev/null 2>&1 || git remote add origin "https://github.com/$REPO.git"
git push -u origin main

echo
echo "Repo:  https://github.com/$REPO"
echo "Demo:  https://joerunpayments.github.io/dbj-financing-finder/  (live about a minute after the Pages run finishes)"
echo "Runs:  https://github.com/$REPO/actions"
